import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Runtime } from '../server/runtime.ts';
import { SettingsStore } from '../server/settings.ts';
import type { AuthMeResponse, SettingsView } from '../shared/types.ts';
import { readZip } from '../server/zip.ts';
import { isPrivate } from '../server/net.ts';

const KEY = Buffer.alloc(32, 9);
const PASSWORD = 'ein-langes-passwort';
const LAN = '172.30.99.20'; // gitleaks:allow (synthetic test address)

function setup(vars: Record<string, string> = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'bm-settings-'));
  const store = new SettingsStore(dataDir);
  const rt = new Runtime({
    env: { DATA_DIR: dataDir, THEMES_DIR: '/nope', ...vars },
    store,
    staticDir: join(import.meta.dirname, '..', 'web', 'public'),
    sessionKey: KEY,
    collect: false,
  });
  rt.start();
  let cookie = '';
  const req = async (path: string, init: RequestInit & { ip?: string; json?: unknown } = {}) => {
    const headers = new Headers(init.headers);
    if (cookie) headers.set('cookie', cookie);
    let body = init.body;
    if (init.json !== undefined) {
      headers.set('content-type', 'application/json');
      body = JSON.stringify(init.json);
    }
    const res = await rt.app.request(path, { ...init, headers, ...(body !== undefined ? { body } : {}) }, {
      incoming: { socket: { remoteAddress: init.ip ?? LAN, remotePort: 50000, remoteFamily: 'IPv4' } },
    });
    const set = res.headers.getSetCookie().map((c) => c.split(';')[0] ?? '').find((c) => c.startsWith('bm_session='));
    if (set) cookie = set;
    return res;
  };
  return { rt, store, dataDir, req, logout: () => (cookie = '') };
}

async function admin(s: ReturnType<typeof setup>) {
  const r = await s.req('/api/setup', { method: 'POST', json: { username: 'admin', password: PASSWORD } });
  expect(r.status).toBe(200);
}

describe('first run', () => {
  it('starts without any configuration and only offers the setup', async () => {
    const s = setup();
    const me = (await (await s.req('/api/auth/me')).json()) as AuthMeResponse;
    expect(me).toMatchObject({ mode: 'setup', authenticated: false, setupAllowed: true });
    expect((await s.req('/api/status')).status).toBe(401);
    expect((await s.req('/api/settings')).status).toBe(401);
  });

  it('refuses the setup from outside the private network, also behind a proxy', async () => {
    const s = setup();
    const body = { username: 'admin', password: PASSWORD };
    expect((await s.req('/api/setup', { method: 'POST', json: body, ip: '203.0.113.7' })).status).toBe(403);
    const viaProxy = await s.req('/api/setup', { method: 'POST', json: body, headers: { 'x-forwarded-for': '10.99.0.5, 203.0.113.7' } }); // gitleaks:allow
    expect(viaProxy.status).toBe(403);
    const me = (await (await s.req('/api/auth/me', { ip: '203.0.113.7' })).json()) as AuthMeResponse;
    expect(me.setupAllowed).toBe(false);
  });

  it('creates the first admin, logs in and closes the setup', async () => {
    const s = setup();
    expect((await s.req('/api/setup', { method: 'POST', json: { username: 'admin', password: 'kurz' } })).status).toBe(400);
    await admin(s);
    const me = (await (await s.req('/api/auth/me')).json()) as AuthMeResponse;
    expect(me).toMatchObject({ mode: 'login', authenticated: true, user: 'admin', admin: true, method: 'local' });
    expect((await s.req('/api/settings')).status).toBe(200);
    expect((await s.req('/api/setup', { method: 'POST', json: { username: 'zwei', password: PASSWORD } })).status).toBe(409);
    expect(readFileSync(join(s.dataDir, 'settings.json'), 'utf8')).not.toContain(PASSWORD);
  });

  it('rejects state-changing requests from other sites and without JSON', async () => {
    const s = setup();
    const cross = await s.req('/api/setup', { method: 'POST', json: { username: 'a', password: PASSWORD }, headers: { origin: 'https://evil.example', host: 'monitor.test' } });
    expect(cross.status).toBe(403);
    const form = await s.req('/api/setup', { method: 'POST', body: 'username=a', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    expect(form.status).toBe(415);
  });
});

describe('proxy mode', () => {
  it('lets everybody behind the trusted proxy change settings', async () => {
    const s = setup({ TRUSTED_PROXIES: LAN });
    const me = (await (await s.req('/api/auth/me', { headers: { 'x-authentik-username': 'michi' } })).json()) as AuthMeResponse;
    expect(me).toMatchObject({ mode: 'proxy', admin: true, user: 'michi' });
    const v = (await (await s.req('/api/settings')).json()) as SettingsView;
    expect(v.fields.find((f) => f.key === 'TRUSTED_PROXIES')).toMatchObject({ locked: true, value: LAN });
    // other addresses do not even reach the app
    expect((await s.req('/api/settings', { ip: '172.30.99.21' })).status).toBe(403); // gitleaks:allow
  });
});

describe('settings', () => {
  it('locks variables set in the environment and lets them win', async () => {
    const s = setup({ STALE_HOURS: '30', FOOTER_TEXT: '' });
    await admin(s);
    const v = (await (await s.req('/api/settings')).json()) as SettingsView;
    expect(v.fields.find((f) => f.key === 'STALE_HOURS')).toMatchObject({ locked: true, value: '30' });
    expect(v.fields.find((f) => f.key === 'FOOTER_TEXT')).toMatchObject({ locked: false }); // empty = unset
    expect((await s.req('/api/settings', { method: 'PUT', json: { values: { STALE_HOURS: '48' } } })).status).toBe(409);
    const ok = await s.req('/api/settings', { method: 'PUT', json: { values: { FOOTER_TEXT: 'Hallo', HISTORY_DAYS: '20' } } });
    expect(ok.status).toBe(200);
    expect(s.rt.config.footerText).toBe('Hallo');
    expect(s.rt.config.historyDays).toBe(20);
    expect(s.rt.config.staleHours).toBe(30);
  });

  it('validates before saving and keeps the old state on errors', async () => {
    const s = setup();
    await admin(s);
    const bad = await s.req('/api/settings', { method: 'PUT', json: { values: { DISPLAY_TZ: 'Mond/Basis' } } });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toContain('Zeitzone');
    expect((await s.req('/api/settings', { method: 'PUT', json: { values: { NOPE: '1' } } })).status).toBe(400);
    expect(s.store.get().values).toEqual({});
  });

  it('stores secrets encrypted and never returns them', async () => {
    const s = setup();
    await admin(s);
    const secret = 'aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb';
    const fp = 'AB:'.repeat(31) + 'AB';
    const r = await s.req('/api/settings', {
      method: 'PUT',
      json: {
        instances: {
          pve: [{ id: 'home', label: 'Zuhause', endpoints: [{ url: 'https://192.0.2.2:8006', fingerprint: fp }, { url: 'https://192.0.2.3:8006', fingerprint: fp }], tokenId: 'monitor@pve!bm', secret }],
          pbs: [{ id: 'main', label: '', endpoints: [{ url: 'https://192.0.2.5:8007', fingerprint: '' }], tokenId: 'monitor@pbs!bm', secret }],
        },
      },
    });
    expect(r.status).toBe(200);
    const v = (await r.json()) as SettingsView;
    expect(v.instances.pve).toEqual([
      expect.objectContaining({ id: 'home', label: 'Zuhause', tokenId: 'monitor@pve!bm', secretSet: true, locked: false }),
    ]);
    expect(JSON.stringify(v)).not.toContain(secret);
    const file = readFileSync(join(s.dataDir, 'settings.json'), 'utf8');
    expect(file).not.toContain(secret);
    expect(file).toContain('PVE_HOME_TOKEN_SECRET');
    expect(s.rt.config.pve[0]!.authHeader).toBe(`PVEAPIToken=monitor@pve!bm=${secret}`);
    expect(s.rt.config.pve[0]!.endpoints).toHaveLength(2);
    expect(s.rt.config.pbs[0]!.label).toBe('main');

    // saving again without a secret keeps it; renaming the label works
    const again = await s.req('/api/settings', {
      method: 'PUT',
      json: { instances: { pve: [{ id: 'home', label: 'Neu', endpoints: v.instances.pve[0]!.endpoints, tokenId: 'monitor@pve!bm' }] } },
    });
    expect(again.status).toBe(200);
    expect(s.rt.config.pve[0]).toMatchObject({ label: 'Neu', authHeader: `PVEAPIToken=monitor@pve!bm=${secret}` });

    // removing the instance removes its keys and secret
    await s.req('/api/settings', { method: 'PUT', json: { instances: { pve: [] } } });
    expect(Object.keys(s.store.get().secrets)).toEqual(['PBS_MAIN_TOKEN_SECRET']);
    expect(s.rt.config.pve).toEqual([]);

    // a new key file cannot decrypt the old secrets
    const other = new SettingsStore(s.dataDir, { keySecret: 'x'.repeat(40) });
    expect(other.decrypt(s.store.get().secrets.PBS_MAIN_TOKEN_SECRET!)).toBeUndefined();
  });

  it('refuses a TRUSTED_PROXIES list that locks out the person saving', async () => {
    const s = setup();
    await admin(s);
    const r = await s.req('/api/settings', { method: 'PUT', json: { values: { TRUSTED_PROXIES: '192.0.2.10' } } });
    expect(r.status).toBe(409);
    expect(((await r.json()) as { error: string }).error).toContain(LAN);
    expect((await s.req('/api/settings', { method: 'PUT', json: { values: { TRUSTED_PROXIES: `192.0.2.10,${LAN}` } } })).status).toBe(200);
  });

  it('falls back to the environment when the saved values are invalid', () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'bm-settings-'));
    const store = new SettingsStore(dataDir);
    store.set({ values: { DISPLAY_TZ: 'Mond/Basis' } });
    const rt = new Runtime({ env: { DATA_DIR: dataDir }, store, staticDir: '/nope', sessionKey: KEY, collect: false });
    rt.start();
    expect(rt.configError).toContain('Zeitzone');
    expect(rt.config.displayTimeZone).toBe('UTC');
  });
});

describe('users', () => {
  it('has admins and viewers; viewers see no settings', async () => {
    const s = setup();
    await admin(s);
    expect((await s.req('/api/users', { method: 'POST', json: { name: 'leser', password: PASSWORD, role: 'viewer' } })).status).toBe(200);
    expect((await s.req('/api/users', { method: 'POST', json: { name: 'leser', password: PASSWORD } })).status).toBe(409);
    // own admin role and own account are protected, the last admin stays
    expect((await s.req('/api/users/admin', { method: 'PUT', json: { role: 'viewer' } })).status).toBe(409);
    expect((await s.req('/api/users/admin', { method: 'DELETE' })).status).toBe(409);

    s.logout();
    const login = await s.req('/api/auth/login', { method: 'POST', json: { username: 'leser', password: PASSWORD } });
    expect(login.status).toBe(200);
    expect((await s.req('/api/status')).status).toBe(200);
    expect((await s.req('/api/settings')).status).toBe(403);
    expect((await s.req('/api/users', { method: 'POST', json: { name: 'x', password: PASSWORD } })).status).toBe(403);
    const me = (await (await s.req('/api/auth/me')).json()) as AuthMeResponse;
    expect(me).toMatchObject({ user: 'leser', admin: false });
  });

  it('ends sessions when the password changes or the user is deleted', async () => {
    const s = setup();
    await admin(s);
    await s.req('/api/users', { method: 'POST', json: { name: 'zweiter', password: PASSWORD, role: 'admin' } });
    s.logout();
    await s.req('/api/auth/login', { method: 'POST', json: { username: 'zweiter', password: PASSWORD } });
    expect((await s.req('/api/status')).status).toBe(200);
    // own password
    expect((await s.req('/api/auth/password', { method: 'POST', json: { current: 'falsch-falsch-falsch', password: 'neues-langes-passwort' } })).status).toBe(400);
    expect((await s.req('/api/auth/password', { method: 'POST', json: { current: PASSWORD, password: 'neues-langes-passwort' } })).status).toBe(200);
    expect((await s.req('/api/status')).status).toBe(200); // fresh cookie

    // admin deletes "zweiter": it cannot log in anymore
    s.logout();
    await s.req('/api/auth/login', { method: 'POST', json: { username: 'admin', password: PASSWORD } });
    expect((await s.req('/api/users/zweiter', { method: 'DELETE' })).status).toBe(200);
    s.logout();
    expect((await s.req('/api/auth/login', { method: 'POST', json: { username: 'zweiter', password: 'neues-langes-passwort' } })).status).toBe(401);
  });
});

// ---- ZIP ----

function zip(files: Record<string, string>, deflate = true): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text);
    const comp = deflate ? deflateRawSync(data) : data;
    const n = Buffer.from(name);
    const loc = Buffer.alloc(30);
    loc.writeUInt32LE(0x04034b50, 0);
    loc.writeUInt16LE(deflate ? 8 : 0, 8);
    loc.writeUInt32LE(comp.length, 18);
    loc.writeUInt32LE(data.length, 22);
    loc.writeUInt16LE(n.length, 26);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(deflate ? 8 : 0, 10);
    cen.writeUInt32LE(comp.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(n.length, 28);
    cen.writeUInt32LE(offset, 42);
    locals.push(loc, n, comp);
    central.push(cen, n);
    offset += 30 + n.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

describe('theme upload', () => {
  it('reads stored and deflated entries within limits', () => {
    expect(readZip(zip({ 'a.txt': 'hallo' }, false), { maxEntries: 5, maxFileSize: 100 })[0]!.data.toString()).toBe('hallo');
    expect(readZip(zip({ 'a.txt': 'hallo' }), { maxEntries: 5, maxFileSize: 100 })[0]!.data.toString()).toBe('hallo');
    expect(() => readZip(zip({ 'a.txt': 'x'.repeat(200) }), { maxEntries: 5, maxFileSize: 100 })).toThrow(/größer/);
    expect(() => readZip(Buffer.from('kein zip'), { maxEntries: 5, maxFileSize: 100 })).toThrow(/ZIP/);
  });

  it('installs a theme from a ZIP (with a folder inside) and deletes it again', async () => {
    const s = setup();
    await admin(s);
    const upload = (body: Buffer, id: string) => s.req(`/api/themes/upload?id=${id}`, { method: 'POST', body, headers: { 'content-type': 'application/zip' } });
    const good = zip({ 'wald/theme.css': ':root { --accent: green; }', 'wald/theme.json': '{"label":"Wald","extends":"neutral"}', '__MACOSX/wald/._theme.css': 'x' });
    const r = await upload(good, 'wald');
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ themes: expect.arrayContaining([expect.objectContaining({ id: 'wald', label: 'Wald', removable: true })]) });
    const css = await (await s.req('/theme/wald/theme.css')).text();
    expect(css).toContain('--accent: green');

    expect((await upload(zip({ 'theme.css': 'x', 'evil.js': 'alert(1)' }), 'boese')).status).toBe(400);
    expect((await upload(zip({ 'logo-light.svg': '<svg/>' }), 'leer')).status).toBe(400);
    expect((await upload(good, 'neutral')).status).toBe(409);
    expect((await upload(good, '../x')).status).toBe(400);

    expect((await s.req('/api/themes/neutral', { method: 'DELETE' })).status).toBe(409);
    expect((await s.req('/api/themes/wald', { method: 'DELETE' })).status).toBe(200);
    expect((await s.req('/theme/wald/theme.css')).status).toBe(404);
  });
});

describe('private networks', () => {
  it('knows private and public addresses', () => {
    // gitleaks:allow (synthetic test addresses)
    const priv = ['10.99.2.3', '172.16.99.1', '172.31.99.255', '192.168.99.1', '127.0.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:192.168.99.1', '100.64.0.1']; // gitleaks:allow
    for (const ip of priv) {
      expect(isPrivate(ip), ip).toBe(true);
    }
    for (const ip of ['8.8.8.8', '172.32.0.1', '203.0.113.7', '2001:db8::1', '', 'kaputt']) expect(isPrivate(ip), ip).toBe(false);
  });
});
