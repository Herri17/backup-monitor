import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SettingsStore } from '../server/settings.ts';

const CLI = path.resolve(import.meta.dirname, '../server/cli.ts');
const SECRET = '11111111-2222-3333-4444-555555555555';
let dir: string;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(env: Record<string, string>, ...args: string[]) {
  return spawnSync(process.execPath, [CLI, 'settings', 'import-env', ...args], {
    env: { PATH: process.env.PATH ?? '', DATA_DIR: dir, ...env },
    encoding: 'utf8',
  });
}

const ENV = {
  TRUSTED_PROXIES: '192.0.2.10', // gitleaks:allow
  THEME: 'bogerpass',
  PVE_INSTANCES: 'homelab',
  PVE_HOMELAB_ENDPOINTS: 'https://192.0.2.2:8006', // gitleaks:allow
  PVE_HOMELAB_TOKEN_ID: 'monitor@pve!x',
  PVE_HOMELAB_TOKEN_SECRET: SECRET,
};

describe('cli settings import-env', () => {
  it('stores every variable, the secret encrypted, and prints names only', () => {
    dir = mkdtempSync(path.join(tmpdir(), 'bm-import-'));
    const r = run(ENV);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('PVE_HOMELAB_TOKEN_SECRET (Secret, verschlüsselt)');
    expect(r.stdout + r.stderr).not.toContain(SECRET);
    const raw = readFileSync(path.join(dir, 'settings.json'), 'utf8');
    expect(raw).not.toContain(SECRET);
    const store = new SettingsStore(dir);
    expect(store.get().values).toMatchObject({ TRUSTED_PROXIES: ENV.TRUSTED_PROXIES, THEME: 'bogerpass', PVE_INSTANCES: 'homelab' });
    expect(store.overlay().PVE_HOMELAB_TOKEN_SECRET).toBe(SECRET);
  });

  it('writes nothing on --dry-run', () => {
    dir = mkdtempSync(path.join(tmpdir(), 'bm-import-'));
    expect(run(ENV, '--dry-run').status).toBe(0);
    expect(new SettingsStore(dir).get().values).toEqual({});
  });

  it('refuses values that would not form a valid configuration', () => {
    dir = mkdtempSync(path.join(tmpdir(), 'bm-import-'));
    const r = run({ ...ENV, PVE_HOMELAB_TOKEN_ID: '' , PVE_HOMELAB_ENDPOINTS: 'ftp://nope' });
    expect(r.status).toBe(1);
    expect(new SettingsStore(dir).get().values).toEqual({});
  });
});
