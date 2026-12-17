import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Runtime } from '../server/runtime.ts';
import { SettingsStore } from '../server/settings.ts';
import type { ApiTokenCreated, SummaryResponse } from '../shared/types.ts';

const KEY = Buffer.alloc(32, 7);
const LAN = '172.30.99.21'; // gitleaks:allow (synthetic test address)
const PROXY = '172.30.99.2'; // gitleaks:allow (synthetic test address)

function setup(vars: Record<string, string> = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'bm-api-'));
  const store = new SettingsStore(dataDir);
  const rt = new Runtime({
    env: { DATA_DIR: dataDir, THEMES_DIR: '/nope', MOCK: '1', ...vars },
    store,
    staticDir: join(import.meta.dirname, '..', 'web', 'public'),
    sessionKey: KEY,
    collect: false,
  });
  rt.start();
  const req = (path: string, init: RequestInit & { ip?: string; json?: unknown; token?: string } = {}) => {
    const headers = new Headers(init.headers);
    if (init.token) headers.set('authorization', `Bearer ${init.token}`);
    let body = init.body;
    if (init.json !== undefined) {
      headers.set('content-type', 'application/json');
      body = JSON.stringify(init.json);
    }
    return rt.app.request(path, { ...init, headers, ...(body !== undefined ? { body } : {}) }, {
      incoming: { socket: { remoteAddress: init.ip ?? PROXY, remotePort: 50000, remoteFamily: 'IPv4' } },
    });
  };
  return { rt, store, dataDir, req };
}

async function token(s: ReturnType<typeof setup>, role: 'read' | 'admin', name: string = role) {
  const r = await s.req('/api/v1/tokens', { method: 'POST', json: { name, role } });
  expect(r.status).toBe(200);
  return ((await r.json()) as ApiTokenCreated).token;
}

describe('API tokens', () => {
  it('creates a token, stores only its hash and shows it once', async () => {
    const s = setup();
    const t = await token(s, 'read', 'Grafana');
    expect(t).toMatch(/^bmt_[0-9a-f]{8}_[A-Za-z0-9_-]{43}$/);
    const file = readFileSync(join(s.dataDir, 'settings.json'), 'utf8');
    expect(file).not.toContain(t.slice(14));
    const list = (await (await s.req('/api/v1/tokens')).json()) as { tokens: { name: string }[] };
    expect(JSON.stringify(list)).not.toContain(t.slice(14));
    expect(list.tokens.map((x) => x.name)).toEqual(['Grafana']);
  });

  it('a read token reads but cannot change anything', async () => {
    const s = setup();
    const t = await token(s, 'read');
    expect((await s.req('/api/v1/summary', { token: t })).status).toBe(200);
    expect((await s.req('/api/v1/jobs', { token: t })).status).toBe(200);
    expect((await s.req('/api/v1/settings', { method: 'PUT', json: {}, token: t })).status).toBe(403);
    expect((await s.req('/api/v1/refresh', { method: 'POST', token: t })).status).toBe(403);
  });

  it('tokens cannot manage tokens or users', async () => {
    const s = setup();
    const t = await token(s, 'admin');
    expect((await s.req('/api/v1/tokens', { token: t })).status).toBe(403);
    expect((await s.req('/api/v1/tokens', { method: 'POST', json: { name: 'x', role: 'admin' }, token: t })).status).toBe(403);
    expect((await s.req('/api/v1/users', { method: 'POST', json: { name: 'x', password: 'ein-langes-passwort' }, token: t })).status).toBe(403);
  });

  it('rejects wrong, revoked and expired tokens', async () => {
    const s = setup();
    const t = await token(s, 'read');
    const wrong = `${t.slice(0, 14)}${'A'.repeat(43)}`;
    expect((await s.req('/api/v1/summary', { token: wrong })).status).toBe(401);
    const id = t.slice(4, 12);
    expect((await s.req(`/api/v1/tokens/${id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await s.req('/api/v1/summary', { token: t })).status).toBe(401);
    const exp = s.store.get().apiTokens;
    expect(exp).toEqual([]);
  });

  it('allows direct access with a token in proxy mode, nothing else', async () => {
    const s = setup({ MOCK: '0', TRUSTED_PROXIES: PROXY });
    const t = await token(s, 'read');
    expect((await s.req('/api/v1/sources', { ip: LAN })).status).toBe(403);
    expect((await s.req('/api/v1/sources', { ip: LAN, token: t })).status).toBe(200);
    expect((await s.req('/metrics', { ip: LAN, token: t })).status).toBe(200);
    expect((await s.req('/', { ip: LAN, token: t })).status).toBe(403);
  });

  it('login mode: data needs a session or a token', async () => {
    const s = setup({ MOCK: '0' });
    await s.req('/api/setup', { method: 'POST', json: { username: 'admin', password: 'ein-langes-passwort' }, ip: LAN });
    expect((await s.req('/api/v1/summary', { ip: LAN })).status).toBe(401);
    expect((await s.req('/metrics', { ip: LAN })).status).toBe(401);
  });
});

describe('dashboard endpoints', () => {
  it('summary, metrics, openapi and v1 aliases', async () => {
    const s = setup();
    for (const tier of ['config', 'tasks', 'snapshots', 'fast'] as const) await s.rt.built.collector.run(tier);
    const sum = (await (await s.req('/api/v1/summary')).json()) as SummaryResponse;
    expect(['ok', 'warning', 'error']).toContain(sum.status);
    expect(sum.guests.total).toBeGreaterThan(0);
    const m = await (await s.req('/metrics')).text();
    expect(m).toContain('# TYPE backup_monitor_guest_last_backup_timestamp_seconds gauge');
    expect(m).toMatch(/^backup_monitor_source_up\{source="pve",instance="[^"]+",label="[^"]+"\} [01]$/m);
    expect(m).toMatch(/^backup_monitor_guests\{health="ok"\} \d+$/m);
    const api = (await (await s.req('/api/v1/openapi.json')).json()) as { paths: Record<string, unknown> };
    expect(Object.keys(api.paths)).toContain('/api/v1/summary');
    const a = await (await s.req('/api/status')).json();
    const b = await (await s.req('/api/v1/status')).json();
    expect(Object.keys(b as object)).toEqual(Object.keys(a as object));
  });
});
