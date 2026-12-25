import { mkdtempSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getRequestListener } from '@hono/node-server';
import { Hono } from 'hono';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Oidc } from '../server/auth/oidc.ts';
import { hashPassword, verifyPassword } from '../server/auth/password.ts';
import { readSession, signValue } from '../server/auth/session.ts';
import { loadConfig, type Config, type OidcConfig } from '../server/config.ts';
import { Runtime } from '../server/runtime.ts';
import { SettingsStore } from '../server/settings.ts';

const KEY = Buffer.alloc(32, 7);
const PASSWORD = 'richtig-langes-passwort';
let HASH = '';

beforeAll(async () => {
  HASH = await hashPassword(PASSWORD);
});

function config(extra: Record<string, string>): Config {
  return loadConfig({ MOCK: '1', ...extra });
}

function makeApp(vars: Record<string, string>, opts: { oidcFactory?: (c: OidcConfig) => Oidc; dataDir?: string } = {}) {
  const dataDir = opts.dataDir ?? mkdtempSync(join(tmpdir(), 'bm-data-'));
  const settings = new SettingsStore(dataDir);
  const rt = new Runtime({
    env: { MOCK: '1', DATA_DIR: dataDir, THEMES_DIR: '/nope', ...vars },
    store: settings,
    staticDir: join(import.meta.dirname, '..', 'web', 'public'),
    sessionKey: KEY,
    collect: false,
    ...(opts.oidcFactory ? { oidcFactory: opts.oidcFactory } : {}),
  });
  rt.start();
  // the handler is swapped on every settings change
  const app = { request: (input: string, init?: RequestInit) => rt.app.request(input, init) } as unknown as Hono;
  return { app, settings, rt };
}

function cookieOf(res: Response): string {
  return (res.headers.getSetCookie() ?? []).map((c) => c.split(';')[0]).join('; ');
}

const json = (body: unknown, cookie = '') => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
  body: JSON.stringify(body),
});

describe('password hashes', () => {
  it('verifies the right password only', async () => {
    expect(await verifyPassword(PASSWORD, HASH)).toBe(true);
    expect(await verifyPassword('falsch', HASH)).toBe(false);
    expect(await verifyPassword(PASSWORD, 'kaputt')).toBe(false);
    expect(HASH).not.toContain(PASSWORD);
  });
});

describe('sessions', () => {
  it('rejects tampered, foreign-key and expired cookies', () => {
    const t = signValue({ user: 'a', admin: true, method: 'local', exp: 100 }, KEY);
    expect(readSession(t, KEY, 50)?.user).toBe('a');
    expect(readSession(t, KEY, 100)).toBeUndefined();
    expect(readSession(t, Buffer.alloc(32, 8), 50)).toBeUndefined();
    const [body, mac] = t.split('.');
    const forged = Buffer.from(JSON.stringify({ user: 'b', admin: true, method: 'local', exp: 100 })).toString('base64url');
    expect(readSession(`${forged}.${mac}`, KEY, 50)).toBeUndefined();
    expect(readSession(`${body}.x`, KEY, 50)).toBeUndefined();
  });
});

describe('session renewal', () => {
  const now = () => Math.floor(Date.now() / 1000);
  const oidc = { OIDC_ISSUER: 'https://idp.example.com/', OIDC_CLIENT_ID: 'x', OIDC_CLIENT_SECRET: 'y', PUBLIC_URL: 'http://m.example.com' };

  it('renews local sessions, but not OIDC sessions', async () => {
    const { app, rt } = makeApp({ AUTH_LOCAL_USER: 'admin', AUTH_LOCAL_PASSWORD_HASH: HASH, ...oidc });
    const get = (value: object) => app.request('/api/status', { headers: { cookie: `bm_session=${signValue(value, KEY)}` } });
    const old = await get({ user: 'freund', admin: true, method: 'oidc', exp: now() + 86400 });
    expect(old.status).toBe(200);
    expect(old.headers.getSetCookie()).toEqual([]);

    const login = await app.request('/api/auth/login', json({ username: 'admin', password: PASSWORD }));
    const session = readSession(cookieOf(login).split('=')[1], KEY, now())!;
    const local = await get({ ...session, exp: now() + 86400 });
    expect(local.status).toBe(200);
    expect(local.headers.getSetCookie()[0]).toMatch(/^bm_session=/);
    expect(rt.built.auth.mode()).toBe('login');
  });
});

describe('auth config', () => {
  it('needs user and hash together, a valid hash and PUBLIC_URL for OIDC', () => {
    expect(() => config({ AUTH_LOCAL_USER: 'admin' })).toThrow(/nur zusammen/);
    expect(() => config({ AUTH_LOCAL_USER: 'admin', AUTH_LOCAL_PASSWORD_HASH: 'klartext' })).toThrow(/kein gültiger Hash/);
    expect(() => config({ OIDC_ISSUER: 'https://idp.example.com', OIDC_CLIENT_ID: 'x', OIDC_CLIENT_SECRET: 'y' })).toThrow(
      /PUBLIC_URL/,
    );
    expect(() =>
      config({ OIDC_ISSUER: 'http://idp.example.com', OIDC_CLIENT_ID: 'x', OIDC_CLIENT_SECRET: 'y', PUBLIC_URL: 'https://m.example.com' }),
    ).toThrow(/https/);
    const c = config({
      OIDC_ISSUER: 'https://idp.example.com/application/o/monitor/',
      OIDC_CLIENT_ID: 'x',
      OIDC_CLIENT_SECRET: 'y',
      PUBLIC_URL: 'https://m.example.com/',
      OIDC_ADMIN_GROUPS: 'admins, ops',
    });
    expect(c.auth.oidc?.redirectUri).toBe('https://m.example.com/auth/oidc/callback');
    expect(c.auth.oidc?.adminGroups).toEqual(['admins', 'ops']);
    expect(c.auth.cookieSecure).toBe(true);
    expect(() => config({ SESSION_SECRET: 'kurz' })).toThrow(/32 Zeichen/);
  });
});

describe('without own login', () => {
  it('keeps the API open in demo mode', async () => {
    const { app } = makeApp({});
    expect((await app.request('/api/status')).status).toBe(200);
    const me = await (await app.request('/api/auth/me')).json();
    expect(me).toMatchObject({ required: false, authenticated: true });
  });
});

describe('local login', () => {
  const cfg = () => ({ AUTH_LOCAL_USER: 'admin', AUTH_LOCAL_PASSWORD_HASH: HASH });

  it('protects the API, logs in, logs out', async () => {
    const { app } = makeApp(cfg());
    expect((await app.request('/api/status')).status).toBe(401);
    expect((await app.request('/api/health')).status).toBe(200);
    expect((await app.request('/api/themes')).status).toBe(200);

    const bad = await app.request('/api/auth/login', json({ username: 'admin', password: 'falsch' }));
    expect(bad.status).toBe(401);
    const ok = await app.request('/api/auth/login', json({ username: 'admin', password: PASSWORD }));
    expect(ok.status).toBe(200);
    const set = ok.headers.getSetCookie()[0]!;
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/SameSite=Lax/i);
    const cookie = cookieOf(ok);

    const status = await app.request('/api/status', { headers: { cookie } });
    expect(status.status).toBe(200);
    expect(await status.json()).toMatchObject({ user: 'admin' });
    const me = await (await app.request('/api/auth/me', { headers: { cookie } })).json();
    expect(me).toMatchObject({ required: true, authenticated: true, user: 'admin', admin: true, method: 'local' });

    const out = await app.request('/api/auth/logout', json({}, cookie));
    expect(out.headers.getSetCookie()[0]).toMatch(/Max-Age=0/);
  });

  it('blocks after 10 failed attempts', async () => {
    const { app } = makeApp(cfg());
    for (let i = 0; i < 10; i++) await app.request('/api/auth/login', json({ username: 'x', password: 'y' }));
    const r = await app.request('/api/auth/login', json({ username: 'admin', password: PASSWORD }));
    expect(r.status).toBe(429);
  });

  it('counts parallel attempts before checking the password', async () => {
    const { app } = makeApp(cfg());
    const all = await Promise.all(Array.from({ length: 30 }, () => app.request('/api/auth/login', json({ username: 'admin', password: 'falsch' }))));
    expect(all.filter((r) => r.status === 401)).toHaveLength(10);
    expect(all.filter((r) => r.status === 429)).toHaveLength(20);
  });

  it('invalid API tokens do not block the login, but are limited themselves', async () => {
    const { app } = makeApp(cfg());
    const states: number[] = [];
    for (let i = 0; i < 12; i++) states.push((await app.request('/api/status', { headers: { authorization: 'Bearer falsch' } })).status);
    expect(states).toEqual([...Array<number>(10).fill(401), 429, 429]);
    expect((await app.request('/api/auth/login', json({ username: 'admin', password: PASSWORD }))).status).toBe(200);
  });

  it('limits request bodies before login, also without Content-Length', async () => {
    const { app } = makeApp(cfg());
    expect((await app.request('/api/auth/login', json({ username: 'admin', password: 'x'.repeat(1024 * 1024) }))).status).toBe(413);
    let n = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (n++ < 50) c.enqueue(new Uint8Array(100_000).fill(97));
        else c.close();
      },
    });
    const r = await app.request('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body, duplex: 'half' } as RequestInit);
    expect(r.status).toBe(413);
    expect(n).toBeLessThan(20);
  });

  it('rejects cross-origin logins', async () => {
    const { app } = makeApp(cfg());
    const r = await app.request('/api/auth/login', {
      ...json({ username: 'admin', password: PASSWORD }),
      headers: { 'content-type': 'application/json', origin: 'https://evil.example', host: 'monitor.example.com' },
    });
    expect(r.status).toBe(403);
  });

  it('cannot be switched off without OIDC', async () => {
    const { app, settings } = makeApp(cfg());
    settings.set({ localLoginEnabled: false }); // e.g. via CLI: ignored without OIDC
    const ok = await app.request('/api/auth/login', json({ username: 'admin', password: PASSWORD }));
    expect(ok.status).toBe(200);
    const r = await app.request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json', cookie: cookieOf(ok) }, body: JSON.stringify({ localLoginEnabled: false }) });
    expect(r.status).toBe(409);
  });
});

// ---- OIDC against a minimal in-process provider ----

describe('OIDC', () => {
  let server: Server;
  let issuer = '';
  let groups: string[] = ['monitor-admins'];
  const codes = new Map<string, string>(); // code → nonce

  beforeAll(async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
    const idp = new Hono();
    idp.get('/.well-known/openid-configuration', (c) =>
      c.json({
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/jwks`,
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
        code_challenge_methods_supported: ['S256'],
      }),
    );
    idp.get('/jwks', (c) => c.json({ keys: [jwk] }));
    idp.post('/token', async (c) => {
      const form = await c.req.parseBody();
      const nonce = codes.get(String(form.code));
      if (!nonce) return c.json({ error: 'invalid_grant' }, 400);
      const idToken = await new SignJWT({ nonce, preferred_username: 'freund', groups })
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setIssuer(issuer)
        .setAudience('monitor')
        .setSubject('u-1')
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);
      return c.json({ access_token: 'at', token_type: 'Bearer', id_token: idToken, expires_in: 300 });
    });
    server = createServer(getRequestListener(idp.fetch));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const addr = server.address();
    issuer = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  });

  afterAll(() => server?.close());

  function oidcSetup(extra: Record<string, string> = {}, dataDir?: string) {
    const vars = {
      AUTH_LOCAL_USER: 'admin',
      AUTH_LOCAL_PASSWORD_HASH: HASH,
      OIDC_ISSUER: 'https://placeholder.example.com',
      OIDC_CLIENT_ID: 'monitor',
      OIDC_CLIENT_SECRET: 'secret',
      PUBLIC_URL: 'http://monitor.test',
      ...extra,
    };
    // the test provider runs on http
    const oidcFactory = (c: OidcConfig) => new Oidc({ ...c, issuer }, { allowInsecure: true });
    return makeApp(vars, { oidcFactory, ...(dataDir ? { dataDir } : {}) });
  }

  async function login(app: Hono): Promise<Response> {
    const start = await app.request('/auth/oidc/start');
    expect(start.status).toBe(302);
    const to = new URL(start.headers.get('location')!);
    expect(to.origin).toBe(issuer);
    expect(to.searchParams.get('code_challenge_method')).toBe('S256');
    expect(to.searchParams.get('redirect_uri')).toBe('http://monitor.test/auth/oidc/callback');
    const nonce = to.searchParams.get('nonce')!;
    codes.set('c1', nonce);
    return app.request(`/auth/oidc/callback?code=c1&state=${to.searchParams.get('state')}&iss=${encodeURIComponent(issuer)}`, {
      headers: { cookie: cookieOf(start) },
    });
  }

  it('logs in with code flow, PKCE, state and nonce', async () => {
    groups = ['monitor-admins'];
    const { app } = oidcSetup({ OIDC_ADMIN_GROUPS: 'monitor-admins' });
    const cb = await login(app);
    expect(cb.status).toBe(302);
    expect(cb.headers.get('location')).toBe('/');
    const cookie = cookieOf(cb).split('; ').find((c) => c.startsWith('bm_session='))!;
    const me = await (await app.request('/api/auth/me', { headers: { cookie } })).json();
    expect(me).toMatchObject({ authenticated: true, user: 'freund', admin: true, method: 'oidc' });
  });

  it('rejects a callback with a wrong state', async () => {
    const { app } = oidcSetup();
    const start = await app.request('/auth/oidc/start');
    const r = await app.request('/auth/oidc/callback?code=c1&state=falsch', { headers: { cookie: cookieOf(start) } });
    expect(r.headers.get('location')).toBe('/?auth_error=rejected');
  });

  it('refuses users outside OIDC_ALLOWED_GROUPS, non-admins get no settings', async () => {
    groups = ['andere'];
    const denied = oidcSetup({ OIDC_ALLOWED_GROUPS: 'monitor-users' });
    expect((await login(denied.app)).headers.get('location')).toBe('/?auth_error=forbidden');

    const { app } = oidcSetup({ OIDC_ADMIN_GROUPS: 'monitor-admins' });
    const cookie = cookieOf(await login(app)).split('; ').find((c) => c.startsWith('bm_session='))!;
    expect((await app.request('/api/status', { headers: { cookie } })).status).toBe(200);
    expect((await app.request('/api/settings', { headers: { cookie } })).status).toBe(403);
  });

  it('switches local login off in the UI and on again via the settings file (CLI)', async () => {
    groups = ['monitor-admins'];
    const dataDir = mkdtempSync(join(tmpdir(), 'bm-data-'));
    const { app } = oidcSetup({ OIDC_ADMIN_GROUPS: 'monitor-admins' }, dataDir);
    const local = await app.request('/api/auth/login', json({ username: 'admin', password: PASSWORD }));
    const localCookie = cookieOf(local);
    const oidcCookie = cookieOf(await login(app)).split('; ').find((c) => c.startsWith('bm_session='))!;

    const off = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: oidcCookie },
      body: JSON.stringify({ localLoginEnabled: false }),
    });
    expect(await off.json()).toMatchObject({ localLoginEnabled: false, writable: true });
    // existing local sessions end, new local logins are refused
    expect((await app.request('/api/status', { headers: { cookie: localCookie } })).status).toBe(401);
    expect((await app.request('/api/auth/login', json({ username: 'admin', password: PASSWORD }))).status).toBe(403);
    const me = (await (await app.request('/api/auth/me')).json()) as { methods: unknown };
    expect(me.methods).toEqual({ local: false, oidc: { label: 'SSO' } });

    // CLI: node server/cli.ts local-login enable (writes the same file)
    new SettingsStore(dataDir).set({ localLoginEnabled: true });
    await new Promise((r) => setTimeout(r, 1100)); // settings cache
    expect((await app.request('/api/auth/login', json({ username: 'admin', password: PASSWORD }))).status).toBe(200);
  });
});
