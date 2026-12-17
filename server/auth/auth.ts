// Own login of the monitor (optional): local user with password and/or OIDC.
// Without AUTH_LOCAL_* and OIDC_* nothing changes: the monitor then relies on
// a reverse proxy with login in front of it (TRUSTED_PROXIES).
//
// Local login can be switched off (UI for admins, CLI in the container) as
// long as OIDC is configured; without OIDC it always stays on, so nobody can
// lock themselves out.

import type { Context, Hono, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AuthMeResponse, SettingsResponse } from '../../shared/types.ts';
import type { Config } from '../config.ts';
import { log } from '../log.ts';
import type { SettingsStore } from '../settings.ts';
import { DUMMY_HASH, verifyPassword } from './password.ts';
import { Oidc, OidcError, type OidcPending } from './oidc.ts';
import { readSession, signValue, verifyValue, type Session } from './session.ts';

const FAIL_WINDOW_S = 15 * 60;
const FAIL_MAX = 10;

/** Paths below /api that work without a session. */
const PUBLIC_API = new Set(['/api/health', '/api/themes', '/api/auth/me', '/api/auth/login', '/api/auth/logout']);

export interface AuthOptions {
  oidc?: Oidc;
  now?: () => number;
}

export class Auth {
  readonly oidc: Oidc | undefined;
  private readonly cfg: Config['auth'];
  private readonly settings: SettingsStore;
  private readonly key: Buffer;
  private readonly now: () => number;
  private readonly fails = new Map<string, { count: number; until: number }>();
  private readonly cookie: string;
  private readonly pendingCookie: string;

  constructor(config: Config, settings: SettingsStore, key: Buffer, opts: AuthOptions = {}) {
    this.cfg = config.auth;
    this.settings = settings;
    this.key = key;
    this.now = opts.now ?? (() => Math.floor(Date.now() / 1000));
    this.oidc = opts.oidc ?? (config.auth.oidc ? new Oidc(config.auth.oidc) : undefined);
    // __Host- cookies: only over https, only for this host, path /.
    this.cookie = this.cfg.cookieSecure ? '__Host-bm_session' : 'bm_session';
    this.pendingCookie = this.cfg.cookieSecure ? '__Host-bm_oidc' : 'bm_oidc';
    if (this.cfg.local && this.oidc && !settings.get().localLoginEnabled) {
      log.info('Lokale Anmeldung ist abgeschaltet (Einstellung), nur OIDC');
    }
  }

  get enabled(): boolean {
    return Boolean(this.cfg.local || this.oidc);
  }

  /** Local login configured and allowed. Without OIDC the switch is ignored. */
  localAllowed(): boolean {
    if (!this.cfg.local) return false;
    return !this.oidc || this.settings.get().localLoginEnabled;
  }

  session(c: Context): Session | undefined {
    const s = readSession(getCookie(c, this.cookie), this.key, this.now());
    if (!s) return undefined;
    if (s.method === 'local' && !this.localAllowed()) return undefined;
    if (s.method === 'oidc' && !this.oidc) return undefined;
    return s;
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

  private clearSession(c: Context): void {
    deleteCookie(c, this.cookie, { path: '/', secure: this.cfg.cookieSecure });
  }

  private me(c: Context): AuthMeResponse {
    const s = this.enabled ? this.session(c) : undefined;
    return {
      required: this.enabled,
      authenticated: !this.enabled || Boolean(s),
      ...(s ? { user: s.user, admin: s.admin, method: s.method } : {}),
      methods: {
        local: this.localAllowed(),
        ...(this.oidc ? { oidc: { label: this.oidc.cfg.label } } : {}),
      },
    };
  }

  /** Same-origin check for state-changing requests (on top of SameSite=Lax). */
  private sameOrigin(c: Context): boolean {
    const origin = c.req.header('origin');
    if (!origin) return true; // non-browser clients; the cookie is SameSite=Lax anyway
    try {
      const o = new URL(origin);
      if (this.cfg.publicUrl && o.origin === new URL(this.cfg.publicUrl).origin) return true;
      return o.host === (c.req.header('x-forwarded-host') ?? c.req.header('host'));
    } catch {
      return false;
    }
  }

  /** Requires a session for /api/* (except PUBLIC_API) when auth is enabled. */
  middleware(): MiddlewareHandler {
    return async (c, next) => {
      if (!this.enabled || !c.req.path.startsWith('/api/') || PUBLIC_API.has(c.req.path)) return next();
      const s = this.session(c);
      if (!s) return c.json({ error: 'Anmeldung erforderlich' }, 401);
      if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && !this.sameOrigin(c)) {
        return c.json({ error: 'Ungültige Herkunft' }, 403);
      }
      // sliding renewal: after half of the lifetime a fresh cookie
      if (s.exp - this.now() < (this.cfg.sessionDays * 86400) / 2) this.setSession(c, s);
      return next();
    };
  }

  register(app: Hono, clientIp: (c: Context) => string): void {
    app.get('/api/auth/me', (c) => c.json(this.me(c)));

    app.post('/api/auth/login', async (c) => {
      if (!this.sameOrigin(c)) return c.json({ error: 'Ungültige Herkunft' }, 403);
      if (!this.localAllowed()) return c.json({ error: 'Die lokale Anmeldung ist abgeschaltet.' }, 403);
      const ip = clientIp(c);
      const now = this.now();
      const f = this.fails.get(ip);
      if (f && f.until > now && f.count >= FAIL_MAX) {
        c.header('Retry-After', String(f.until - now));
        return c.json({ error: 'Zu viele Fehlversuche. Bitte später erneut versuchen.' }, 429);
      }
      let body: { username?: unknown; password?: unknown };
      try {
        body = await c.req.json();
      } catch {
        return c.json({ error: 'Ungültige Anfrage' }, 400);
      }
      const username = typeof body.username === 'string' ? body.username.slice(0, 64) : '';
      const password = typeof body.password === 'string' ? body.password.slice(0, 1024) : '';
      const local = this.cfg.local!;
      const userOk = username === local.user;
      const passOk = await verifyPassword(password, userOk ? local.passwordHash : DUMMY_HASH);
      if (!userOk || !passOk) {
        const entry = f && f.until > now ? f : { count: 0, until: now + FAIL_WINDOW_S };
        entry.count++;
        this.fails.set(ip, entry);
        if (this.fails.size > 10_000) this.fails.clear();
        log.warn('Lokale Anmeldung fehlgeschlagen', { ip, user: username });
        return c.json({ error: 'Benutzername oder Passwort falsch.' }, 401);
      }
      this.fails.delete(ip);
      this.setSession(c, { user: local.user, admin: true, method: 'local' });
      log.info('Angemeldet (lokal)', { user: local.user, ip });
      return c.json({ ok: true });
    });

    app.post('/api/auth/logout', (c) => {
      if (!this.sameOrigin(c)) return c.json({ error: 'Ungültige Herkunft' }, 403);
      this.clearSession(c);
      return c.json({ ok: true });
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
        const admin = this.oidc.isAdmin(id.groups);
        this.setSession(c, { user: id.user, admin, method: 'oidc' });
        log.info('Angemeldet (OIDC)', { user: id.user, admin });
        return c.redirect('/', 302);
      } catch (e) {
        return c.redirect(`/?auth_error=${e instanceof OidcError ? e.code : 'rejected'}`, 302);
      }
    });

    const settingsView = (): SettingsResponse => ({
      localLoginEnabled: this.localAllowed(),
      localConfigured: Boolean(this.cfg.local),
      oidcConfigured: Boolean(this.oidc),
      writable: this.settings.writable(),
    });

    app.get('/api/settings', (c) => {
      const s = this.session(c);
      if (!s?.admin) return c.json({ error: 'Nur für Admins' }, 403);
      return c.json(settingsView());
    });

    app.put('/api/settings', async (c) => {
      const s = this.session(c);
      if (!s?.admin) return c.json({ error: 'Nur für Admins' }, 403);
      let body: { localLoginEnabled?: unknown };
      try {
        body = await c.req.json();
      } catch {
        return c.json({ error: 'Ungültige Anfrage' }, 400);
      }
      if (typeof body.localLoginEnabled !== 'boolean') return c.json({ error: 'Ungültige Anfrage' }, 400);
      if (!body.localLoginEnabled && !this.oidc) {
        return c.json({ error: 'Ohne OIDC lässt sich die lokale Anmeldung nicht abschalten.' }, 409);
      }
      try {
        this.settings.set({ localLoginEnabled: body.localLoginEnabled });
      } catch (e) {
        log.error('Einstellung nicht gespeichert', { error: String(e) });
        return c.json({ error: 'DATA_DIR ist nicht beschreibbar (Volume einhängen).' }, 500);
      }
      log.info(`Lokale Anmeldung ${body.localLoginEnabled ? 'eingeschaltet' : 'abgeschaltet'}`, { by: s.user });
      return c.json(settingsView());
    });
  }
}
