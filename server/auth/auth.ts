// Access control. Four modes (see AuthMode in shared/types.ts):
//   login  own login: local users (settings.json or AUTH_LOCAL_*) and/or OIDC
//   proxy  no own login, a reverse proxy with login in front (TRUSTED_PROXIES):
//          everybody behind it may use everything, including the settings
//   setup  fresh installation: the first visitor from a private network
//          creates the admin, nothing else is reachable until then
//   open   demo mode (MOCK) without login
//   locked the saved settings are unusable and with them the access rules:
//          closed until repaired on the server (never fall back to setup/proxy)
//
// Local login can be switched off (UI for admins, CLI in the container) as
// long as OIDC is configured; without OIDC it always stays on, so nobody can
// lock themselves out.

import { createHmac } from 'node:crypto';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { getConnInfo } from '@hono/node-server/conninfo';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AuthMeResponse, AuthMode, UserInfo } from '../../shared/types.ts';
import type { Config } from '../config.ts';
import { log } from '../log.ts';
import { clientAddress, forwardedChain, isPrivate, normalizeIp } from '../net.ts';
import { USER_NAME, type SettingsStore, type StoredUser } from '../settings.ts';
import { DUMMY_HASH, hashPassword, verifyPassword } from './password.ts';
import { Oidc, OidcError, type OidcPending } from './oidc.ts';
import { readSession, signValue, verifyValue, type Session } from './session.ts';
import { Tokens } from './tokens.ts';

const FAIL_WINDOW_S = 15 * 60;
const FAIL_MAX = 10;
const FAIL_ENTRIES = 10_000;
export const MIN_PASSWORD = 12;

/** Paths below /api that work without a session. */
const PUBLIC_API = new Set(['/api/health', '/api/themes', '/api/auth/me', '/api/auth/login', '/api/auth/logout', '/api/setup']);

/** /api/v1/x is the documented, stable name of /api/x. */
export const apiPath = (path: string): string => (path.startsWith('/api/v1/') ? `/api/${path.slice(8)}` : path);

export type FailMap = Map<string, { count: number; until: number }>;

export interface AuthOptions {
  oidc?: Oidc;
  now?: () => number;
  /** Shared across reloads, so a settings change does not reset the lockout. */
  fails?: FailMap;
  /** Access rules from the settings were lost at start (see Runtime.start). */
  accessLost?: () => boolean;
}

export interface Principal {
  user?: string;
  admin: boolean;
  method?: 'local' | 'oidc' | 'proxy' | 'token';
}

export class AuthError extends Error {
  readonly status: 400 | 403 | 404 | 409 | 500;
  constructor(message: string, status: 400 | 403 | 404 | 409 | 500) {
    super(message);
    this.status = status;
  }
}

export class Auth {
  readonly oidc: Oidc | undefined;
  readonly tokens: Tokens;
  private readonly config: Config;
  private readonly cfg: Config['auth'];
  private readonly settings: SettingsStore;
  private readonly key: Buffer;
  private readonly now: () => number;
  private readonly fails: FailMap;
  private readonly accessLost: () => boolean;
  private readonly cookie: string;
  private readonly pendingCookie: string;

  constructor(config: Config, settings: SettingsStore, key: Buffer, opts: AuthOptions = {}) {
    this.config = config;
    this.cfg = config.auth;
    this.settings = settings;
    this.key = key;
    this.now = opts.now ?? (() => Math.floor(Date.now() / 1000));
    this.fails = opts.fails ?? new Map();
    this.accessLost = opts.accessLost ?? (() => false);
    this.oidc = opts.oidc ?? (config.auth.oidc ? new Oidc(config.auth.oidc) : undefined);
    this.tokens = new Tokens(settings, this.now);
    // __Host- cookies: only over https, only for this host, path /.
    this.cookie = this.cfg.cookieSecure ? '__Host-bm_session' : 'bm_session';
    this.pendingCookie = this.cfg.cookieSecure ? '__Host-bm_oidc' : 'bm_oidc';
  }

  // ---- users ----

  /** Local users: AUTH_LOCAL_USER from the environment (always admin) plus the stored ones. */
  private localUsers(): (StoredUser & { env?: boolean })[] {
    const stored = this.settings.get().users;
    const env = this.cfg.local;
    if (!env) return stored;
    return [{ name: env.user, hash: env.passwordHash, role: 'admin', env: true }, ...stored.filter((u) => u.name !== env.user)];
  }

  users(): UserInfo[] {
    return this.localUsers().map((u) => ({ name: u.name, role: u.role, ...(u.env ? { env: true } : {}) }));
  }

  private hasLocal(): boolean {
    return Boolean(this.cfg.local) || this.settings.get().users.length > 0;
  }

  mode(): AuthMode {
    if (this.hasLocal() || this.oidc) return 'login';
    if (this.settings.broken() || this.accessLost()) return 'locked';
    if (this.config.mock) return 'open';
    if (this.config.trustedProxies.length > 0) return 'proxy';
    return 'setup';
  }

  /** Own login active (local users and/or OIDC). */
  get enabled(): boolean {
    return this.mode() === 'login';
  }

  /** Local login configured and allowed. Without OIDC the switch is ignored. */
  localAllowed(): boolean {
    if (!this.hasLocal()) return false;
    return !this.oidc || this.settings.get().localLoginEnabled;
  }

  private pv(hash: string): string {
    return createHmac('sha256', this.key).update(hash).digest('base64url').slice(0, 12);
  }

  session(c: Context): Session | undefined {
    if (this.mode() !== 'login') return undefined;
    const s = readSession(getCookie(c, this.cookie), this.key, this.now());
    if (!s) return undefined;
    if (s.method === 'local') {
      if (!this.localAllowed()) return undefined;
      const u = this.localUsers().find((x) => x.name === s.user);
      if (!u || s.pv !== this.pv(u.hash)) return undefined;
      return { ...s, admin: u.role === 'admin' };
    }
    if (s.method === 'oidc' && !this.oidc) return undefined;
    return s;
  }

  /** Bearer value of the request, if any. */
  private bearer(c: Context): string | undefined {
    const h = c.req.header('authorization');
    const m = h ? /^Bearer\s+(\S+)$/i.exec(h) : null;
    return m?.[1];
  }

  /**
   * API token of the request: undefined = none sent, false = sent but invalid,
   * otherwise the principal. Cached per request.
   */
  token(c: Context): Principal | false | undefined {
    const cached = c.get('bmToken' as never) as Principal | false | undefined | null;
    if (cached !== undefined) return cached === null ? undefined : cached;
    const value = this.bearer(c);
    let p: Principal | false | undefined;
    if (value === undefined) p = undefined;
    else {
      const t = this.tokens.verify(value);
      p = t ? { user: `token:${t.name}`, admin: t.role === 'admin', method: 'token' } : false;
    }
    c.set('bmToken' as never, (p === undefined ? null : p) as never);
    return p;
  }

  /** Who is asking, or undefined (not logged in, setup pending). */
  principal(c: Context): Principal | undefined {
    const t = this.token(c);
    if (t === false) return undefined;
    if (t) return t;
    switch (this.mode()) {
      case 'login': {
        const s = this.session(c);
        return s ? { user: s.user, admin: s.admin, method: s.method } : undefined;
      }
      case 'proxy': {
        const user = c.req.header('x-authentik-username') ?? c.req.header('remote-user');
        return { admin: true, method: 'proxy', ...(user ? { user } : {}) };
      }
      case 'open':
        return { admin: true };
      default:
        return undefined;
    }
  }

  isAdmin(c: Context): boolean {
    return this.principal(c)?.admin === true;
  }

  private setSession(c: Context, s: Omit<Session, 'exp'>): void {
    const exp = this.now() + this.cfg.sessionDays * 86400;
    setCookie(c, this.cookie, signValue({ ...s, exp }, this.key), {
      path: '/',
      httpOnly: true,
      secure: this.cfg.cookieSecure,
      sameSite: 'Lax',
      maxAge: this.cfg.sessionDays * 86400,
    });
  }

  private loginLocal(c: Context, u: StoredUser): void {
    this.setSession(c, { user: u.name, admin: u.role === 'admin', method: 'local', pv: this.pv(u.hash) });
  }

  private clearSession(c: Context): void {
    deleteCookie(c, this.cookie, { path: '/', secure: this.cfg.cookieSecure });
  }

  /** Address of the client, behind a trusted proxy from X-Forwarded-For. */
  clientIp(c: Context): string {
    let ip = '';
    try {
      ip = normalizeIp(getConnInfo(c).remote.address);
    } catch {
      /* no socket (tests) */
    }
    return clientAddress(ip, c.req.header('x-forwarded-for'), this.config.trustedProxies);
  }

  /**
   * Counts an attempt and returns the seconds to wait if there were too many.
   * Counting happens before the (slow) check, so parallel attempts cannot slip
   * through. Logins and API tokens use separate keys.
   */
  private attempt(key: string): number | undefined {
    const now = this.now();
    const f = this.fails.get(key);
    const entry = f && f.until > now ? f : { count: 0, until: now + FAIL_WINDOW_S };
    if (entry.count >= FAIL_MAX) return entry.until - now;
    entry.count++;
    this.fails.set(key, entry);
    if (this.fails.size > FAIL_ENTRIES) {
      for (const [k, e] of this.fails) if (e.until <= now) this.fails.delete(k);
      // still too many: drop the oldest
      for (const k of this.fails.keys()) {
        if (this.fails.size <= FAIL_ENTRIES) break;
        this.fails.delete(k);
      }
    }
    return undefined;
  }

  /** Setup is only offered to clients in a private network, including every proxy hop. */
  setupAllowed(c: Context): boolean {
    let ip = '';
    try {
      ip = normalizeIp(getConnInfo(c).remote.address);
    } catch {
      /* no socket (tests): treat as local */
      ip = '127.0.0.1';
    }
    return [ip, ...forwardedChain((n) => c.req.header(n))].every(isPrivate);
  }

  private me(c: Context): AuthMeResponse {
    const mode = this.mode();
    const p = this.principal(c);
    return {
      mode,
      required: mode === 'login',
      authenticated: Boolean(p),
      ...(p?.user ? { user: p.user } : {}),
      ...(p ? { admin: p.admin } : {}),
      ...(p?.method ? { method: p.method } : {}),
      ...(mode === 'setup' ? { setupAllowed: this.setupAllowed(c) } : {}),
      methods: {
        local: this.localAllowed(),
        ...(this.oidc ? { oidc: { label: this.oidc.cfg.label } } : {}),
      },
    };
  }

  /** Same-origin check for state-changing requests (on top of SameSite=Lax). */
  private sameOrigin(c: Context): boolean {
    if (c.req.header('sec-fetch-site') === 'cross-site') return false;
    const origin = c.req.header('origin');
    if (!origin) return true; // non-browser clients; browsers always send Origin on POST/PUT/DELETE
    try {
      const o = new URL(origin);
      if (this.cfg.publicUrl && o.origin === new URL(this.cfg.publicUrl).origin) return true;
      return o.host === (c.req.header('x-forwarded-host') ?? c.req.header('host'));
    } catch {
      return false;
    }
  }

  /**
   * - state-changing requests: same origin, JSON or ZIP body (no simple cross-site forms)
   * - login mode: session for /api/* except PUBLIC_API
   * - setup mode: only PUBLIC_API until the admin exists
   */
  middleware(): MiddlewareHandler {
    return async (c, next) => {
      if (!c.req.path.startsWith('/api/')) return next();
      const path = apiPath(c.req.path);
      const token = this.token(c);
      if (token === false) {
        // wrong or expired token: limited like failed logins, but counted separately
        const ip = this.clientIp(c);
        const wait = this.attempt(`token:${ip}`);
        log.warn('Ungültiger API-Token', { ip, path });
        if (wait !== undefined) {
          c.header('Retry-After', String(wait));
          return c.json({ error: 'Zu viele Fehlversuche. Bitte später erneut versuchen.' }, 429);
        }
        c.header('WWW-Authenticate', 'Bearer error="invalid_token"');
        return c.json({ error: 'Ungültiger oder abgelaufener API-Token' }, 401);
      }
      if (token) {
        // no cookies involved, so no CSRF checks; changes still need JSON and an admin token
        if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
          const type = (c.req.header('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
          if (c.req.method === 'POST' && type !== 'application/json' && type !== 'application/zip' && type !== '') {
            return c.json({ error: 'Content-Type application/json erwartet' }, 415);
          }
          if (!token.admin) return c.json({ error: 'Dieser Token darf nur lesen.' }, 403);
        }
        return next();
      }
      if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
        if (!this.sameOrigin(c)) return c.json({ error: 'Ungültige Herkunft' }, 403);
        // Only POST can be sent cross-site as a "simple" form; PUT/DELETE always need a CORS preflight.
        const type = (c.req.header('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
        if (c.req.method === 'POST' && path !== '/api/auth/logout' && type !== 'application/json' && type !== 'application/zip') {
          return c.json({ error: 'Content-Type application/json erwartet' }, 415);
        }
      }
      if (PUBLIC_API.has(path)) return next();
      const mode = this.mode();
      if (mode === 'setup') return c.json({ error: 'Ersteinrichtung erforderlich', setup: true }, 401);
      if (mode === 'locked') return c.json({ error: 'Zugriff gesperrt: Die gespeicherten Einstellungen sind unbrauchbar.' }, 503);
      if (mode !== 'login') return next();
      const s = this.session(c);
      if (!s) return c.json({ error: 'Anmeldung erforderlich' }, 401);
      // sliding renewal: after half of the lifetime a fresh cookie. Not for OIDC:
      // access and groups are only checked at login, so that has to happen again.
      if (s.method === 'local' && s.exp - this.now() < (this.cfg.sessionDays * 86400) / 2) this.setSession(c, s);
      return next();
    };
  }

  // ---- user management (admins) ----

  private assertAdminRemains(users: StoredUser[]): void {
    if (this.cfg.local || this.oidc) return; // env admin or OIDC admins remain
    if (!users.some((u) => u.role === 'admin')) {
      throw new AuthError('Es muss mindestens ein Admin bleiben.', 409);
    }
  }

  private save(users: StoredUser[]): void {
    try {
      this.settings.set({ users });
    } catch (e) {
      log.error('Benutzer nicht gespeichert', { error: String(e) });
      throw new AuthError(`${this.settings.dir} ist nicht beschreibbar (Volume für DATA_DIR einhängen).`, 500);
    }
  }

  private checkNew(name: unknown, password: unknown): { name: string; password: string } {
    if (typeof name !== 'string' || !USER_NAME.test(name)) {
      throw new AuthError('Benutzername: 1–64 Zeichen, Buchstaben, Ziffern, . _ @ -', 400);
    }
    if (typeof password !== 'string' || password.length < MIN_PASSWORD || password.length > 1024) {
      throw new AuthError(`Passwort: mindestens ${MIN_PASSWORD} Zeichen`, 400);
    }
    return { name, password };
  }

  /** first: only as the very first user (setup). */
  async addUser(name: unknown, password: unknown, role: unknown, first = false): Promise<StoredUser> {
    const n = this.checkNew(name, password);
    const user: StoredUser = { name: n.name, hash: await hashPassword(n.password), role: role === 'viewer' ? 'viewer' : 'admin' };
    // no await from here on: check and save must not interleave with other requests
    if (first && this.mode() !== 'setup') throw new AuthError('Die Einrichtung ist bereits abgeschlossen.', 409);
    if (this.localUsers().some((u) => u.name === n.name)) throw new AuthError('Benutzer existiert bereits', 409);
    this.save([...this.settings.get().users, user]);
    return user;
  }

  async updateUser(by: Principal, name: string, patch: { role?: unknown; password?: unknown }): Promise<void> {
    if (this.cfg.local?.user === name) throw new AuthError('Dieser Benutzer ist per Umgebung festgelegt (AUTH_LOCAL_USER).', 409);
    const hash = patch.password !== undefined ? await hashPassword(this.checkNew(name, patch.password).password) : undefined;
    // no await from here on, see addUser
    const users = this.settings.get().users.map((u) => ({ ...u }));
    const u = users.find((x) => x.name === name);
    if (!u) throw new AuthError('Unbekannter Benutzer', 404);
    if (patch.role !== undefined) {
      if (patch.role !== 'admin' && patch.role !== 'viewer') throw new AuthError('Rolle: admin oder viewer', 400);
      if (by.method === 'local' && by.user === name && patch.role !== 'admin') throw new AuthError('Die eigene Admin-Rolle lässt sich nicht entziehen.', 409);
      u.role = patch.role;
    }
    if (hash !== undefined) u.hash = hash;
    this.assertAdminRemains(users);
    this.save(users);
  }

  deleteUser(by: Principal, name: string): void {
    if (this.cfg.local?.user === name) throw new AuthError('Dieser Benutzer ist per Umgebung festgelegt (AUTH_LOCAL_USER).', 409);
    if (by.method === 'local' && by.user === name) throw new AuthError('Das eigene Konto lässt sich nicht löschen.', 409);
    const users = this.settings.get().users.filter((u) => u.name !== name);
    if (users.length === this.settings.get().users.length) throw new AuthError('Unbekannter Benutzer', 404);
    this.assertAdminRemains(users);
    this.save(users);
  }

  register(app: Hono, clientIp: (c: Context) => string): void {
    const fail = (c: Context, e: unknown) => {
      if (e instanceof AuthError) return c.json({ error: e.message }, e.status);
      throw e;
    };
    const body = async (c: Context): Promise<Record<string, unknown>> => {
      try {
        const b = (await c.req.json()) as unknown;
        return b && typeof b === 'object' ? (b as Record<string, unknown>) : {};
      } catch {
        return {};
      }
    };

    app.get('/api/auth/me', (c) => c.json(this.me(c)));

    app.post('/api/auth/login', async (c) => {
      if (!this.localAllowed()) return c.json({ error: 'Die lokale Anmeldung ist abgeschaltet.' }, 403);
      const ip = clientIp(c);
      const wait = this.attempt(`login:${ip}`);
      if (wait !== undefined) {
        c.header('Retry-After', String(wait));
        return c.json({ error: 'Zu viele Fehlversuche. Bitte später erneut versuchen.' }, 429);
      }
      const b = await body(c);
      const username = typeof b.username === 'string' ? b.username.slice(0, 64) : '';
      const password = typeof b.password === 'string' ? b.password.slice(0, 1024) : '';
      const user = this.localUsers().find((u) => u.name === username);
      const passOk = await verifyPassword(password, user?.hash ?? DUMMY_HASH);
      if (!user || !passOk) {
        log.warn('Lokale Anmeldung fehlgeschlagen', { ip, user: username });
        return c.json({ error: 'Benutzername oder Passwort falsch.' }, 401);
      }
      this.fails.delete(`login:${ip}`);
      this.loginLocal(c, user);
      log.info('Angemeldet (lokal)', { user: user.name, ip });
      return c.json({ ok: true });
    });

    app.post('/api/auth/logout', (c) => {
      this.clearSession(c);
      return c.json({ ok: true });
    });

    // First run: the first visitor from a private network creates the admin.
    app.post('/api/setup', async (c) => {
      if (this.mode() !== 'setup') return c.json({ error: 'Die Einrichtung ist bereits abgeschlossen.' }, 409);
      if (!this.setupAllowed(c)) {
        log.warn('Ersteinrichtung von außerhalb des lokalen Netzes abgewiesen', { ip: clientIp(c) });
        return c.json({ error: 'Die Ersteinrichtung ist nur aus dem lokalen Netz möglich.' }, 403);
      }
      const b = await body(c);
      let u: StoredUser;
      try {
        u = await this.addUser(b.username, b.password, 'admin', true);
      } catch (e) {
        return fail(c, e);
      }
      this.loginLocal(c, u);
      log.info('Ersteinrichtung: Admin angelegt', { user: u.name, ip: clientIp(c) });
      return c.json({ ok: true });
    });

    // own password (local users)
    app.post('/api/auth/password', async (c) => {
      const s = this.session(c);
      if (!s || s.method !== 'local') return c.json({ error: 'Nur für lokale Benutzer' }, 403);
      const b = await body(c);
      const u = this.localUsers().find((x) => x.name === s.user);
      if (!u || u.env) return c.json({ error: 'Dieser Benutzer ist per Umgebung festgelegt (AUTH_LOCAL_USER).' }, 409);
      if (typeof b.current !== 'string' || !(await verifyPassword(b.current, u.hash))) {
        return c.json({ error: 'Aktuelles Passwort falsch.' }, 400);
      }
      try {
        await this.updateUser({ user: s.user, admin: s.admin, method: 'local' }, s.user, { password: b.password });
      } catch (e) {
        return fail(c, e);
      }
      const fresh = this.settings.get().users.find((x) => x.name === s.user)!;
      this.loginLocal(c, fresh);
      log.info('Passwort geändert', { user: s.user });
      return c.json({ ok: true });
    });

    // users are managed in the browser only, not with API tokens
    const admin = (c: Context): Principal | undefined => {
      const p = this.principal(c);
      return p?.admin && p.method !== 'token' ? p : undefined;
    };

    app.on('POST', ['/api/users', '/api/v1/users'], async (c) => {
      const p = admin(c);
      if (!p) return c.json({ error: 'Nur für Admins' }, 403);
      const b = await body(c);
      try {
        await this.addUser(b.name, b.password, b.role);
      } catch (e) {
        return fail(c, e);
      }
      log.info('Benutzer angelegt', { user: b.name, role: b.role, by: p.user });
      return c.json({ users: this.users() });
    });

    app.on('PUT', ['/api/users/:name', '/api/v1/users/:name'], async (c) => {
      const p = admin(c);
      if (!p) return c.json({ error: 'Nur für Admins' }, 403);
      const b = await body(c);
      const name = c.req.param('name') ?? '';
      try {
        await this.updateUser(p, name, { role: b.role, password: b.password });
      } catch (e) {
        return fail(c, e);
      }
      log.info('Benutzer geändert', { user: name, by: p.user, role: b.role, password: b.password !== undefined });
      return c.json({ users: this.users() });
    });

    app.on('DELETE', ['/api/users/:name', '/api/v1/users/:name'], (c) => {
      const p = admin(c);
      if (!p) return c.json({ error: 'Nur für Admins' }, 403);
      const name = c.req.param('name') ?? '';
      try {
        this.deleteUser(p, name);
      } catch (e) {
        return fail(c, e);
      }
      log.info('Benutzer gelöscht', { user: name, by: p.user });
      return c.json({ users: this.users() });
    });

    app.get('/auth/oidc/start', async (c) => {
      if (!this.oidc) return c.text('OIDC ist nicht eingerichtet.', 404);
      try {
        const { url, pending } = await this.oidc.start(this.now());
        setCookie(c, this.pendingCookie, signValue(pending, this.key), {
          path: '/',
          httpOnly: true,
          secure: this.cfg.cookieSecure,
          sameSite: 'Lax',
          maxAge: 600,
        });
        return c.redirect(url.href, 302);
      } catch (e) {
        return c.redirect(`/?auth_error=${e instanceof OidcError ? e.code : 'provider'}`, 302);
      }
    });

    app.get('/auth/oidc/callback', async (c) => {
      if (!this.oidc) return c.text('OIDC ist nicht eingerichtet.', 404);
      const pending = verifyValue<OidcPending>(getCookie(c, this.pendingCookie), this.key);
      deleteCookie(c, this.pendingCookie, { path: '/', secure: this.cfg.cookieSecure });
      if (!pending || pending.exp <= this.now()) return c.redirect('/?auth_error=expired', 302);
      // The provider redirects to redirect_uri; rebuild it from PUBLIC_URL, not from
      // Host headers (a proxy may rewrite them).
      const incoming = new URL(c.req.url);
      const callback = new URL(this.oidc.cfg.redirectUri);
      callback.search = incoming.search;
      try {
        const id = await this.oidc.finish(callback, pending);
        if (!this.oidc.allowed(id.groups)) {
          log.warn('OIDC-Anmeldung ohne erlaubte Gruppe', { user: id.user });
          return c.redirect('/?auth_error=forbidden', 302);
        }
        const isAdmin = this.oidc.isAdmin(id.groups);
        this.setSession(c, { user: id.user, admin: isAdmin, method: 'oidc' });
        log.info('Angemeldet (OIDC)', { user: id.user, admin: isAdmin });
        return c.redirect('/', 302);
      } catch (e) {
        return c.redirect(`/?auth_error=${e instanceof OidcError ? e.code : 'rejected'}`, 302);
      }
    });
  }
}
