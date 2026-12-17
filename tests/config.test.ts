import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig, mergeEnv, normalizeFingerprint } from '../server/config.ts';

const FP = 'AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA';
const FP2 = 'BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB:BB';

const env = {
  PVE_INSTANCES: 'homelab',
  PVE_HOMELAB_LABEL: 'PVE-Homelab',
  PVE_HOMELAB_ENDPOINTS: 'https://192.0.2.2:8006,https://192.0.2.3:8006',
  PVE_HOMELAB_FINGERPRINTS: `${FP},${FP2.toLowerCase().replace(/:/g, '')}`,
  PVE_HOMELAB_TOKEN_ID: 'monitor@pve!backup-monitor',
  PVE_HOMELAB_TOKEN_SECRET: '00000000-0000-0000-0000-000000000000',
  PBS_INSTANCES: 'main',
  PBS_MAIN_LABEL: 'pbs',
  PBS_MAIN_ENDPOINT: 'https://192.0.2.5:8007',
  PBS_MAIN_TOKEN_ID: 'monitor@pbs!backup-monitor',
  PBS_MAIN_TOKEN_SECRET: 'abc',
  STALE_OVERRIDES: '101=168, 112:48',
  TRUSTED_PROXIES: '192.0.2.252',
};

describe('config', () => {
  it('parses a complete setup', () => {
    const c = loadConfig(env);
    expect(c.pve[0]!.endpoints).toEqual([
      { url: 'https://192.0.2.2:8006', fingerprint: FP },
      { url: 'https://192.0.2.3:8006', fingerprint: FP2 },
    ]);
    expect(c.pve[0]!.authHeader).toBe('PVEAPIToken=monitor@pve!backup-monitor=00000000-0000-0000-0000-000000000000');
    expect(c.pbs[0]!.authHeader).toBe('PBSAPIToken=monitor@pbs!backup-monitor:abc');
    expect(c.pbs[0]!.endpoint).toEqual({ url: 'https://192.0.2.5:8007' });
    expect([...c.staleOverrides]).toEqual([
      [101, 168],
      [112, 48],
    ]);
    expect(c.staleHours).toBe(26);
    expect(c.trustedProxies).toEqual(['192.0.2.252']);
    expect(c.displayTimeZone).toBe('UTC');
    expect(c.scheduleTimeZone).toBe('UTC');
    expect(c.footerText).toBe('Nur lesend.');
  });

  it('takes time zones from DISPLAY_TZ, SCHEDULE_TZ and TZ', () => {
    expect(loadConfig({ ...env, TZ: 'Europe/Berlin' }).displayTimeZone).toBe('Europe/Berlin');
    expect(loadConfig({ ...env, TZ: 'Europe/Berlin', DISPLAY_TZ: 'Europe/Vienna' }).displayTimeZone).toBe('Europe/Vienna');
    expect(loadConfig({ ...env, DISPLAY_TZ: '' }).displayTimeZone).toBe('UTC');
    const c = loadConfig({ ...env, TZ: 'Europe/Berlin', SCHEDULE_TZ: 'America/New_York' });
    expect([c.displayTimeZone, c.scheduleTimeZone]).toEqual(['Europe/Berlin', 'America/New_York']);
  });

  it('takes the footer text from FOOTER_TEXT, empty = none', () => {
    expect(loadConfig({ ...env, FOOTER_TEXT: ' Hallo ' }).footerText).toBe('Hallo');
    expect(loadConfig({ ...env, FOOTER_TEXT: '' }).footerText).toBe('');
  });

  it.each([
    [{ PVE_HOMELAB_ENDPOINTS: 'http://192.0.2.2:8006' }, 'https'],
    [{ PVE_HOMELAB_FINGERPRINTS: FP }, 'Fingerprints für 2 Endpunkte'],
    [{ PVE_HOMELAB_TOKEN_SECRET: '' }, 'PVE_HOMELAB_TOKEN_SECRET fehlt'],
    [{ PBS_MAIN_TOKEN_ID: 'monitor@pbs' }, 'user@realm!tokenname'],
    [{ STALE_OVERRIDES: '101' }, 'STALE_OVERRIDES'],
    [{ DISPLAY_TZ: 'Mars/Olympus' }, 'Zeitzone'],
    [{ PVE_INSTANCES: 'Home Lab' }, 'Instanz-ID'],
  ])('rejects %o', (patch, message) => {
    expect(() => loadConfig({ ...env, ...patch })).toThrow(ConfigError);
    expect(() => loadConfig({ ...env, ...patch })).toThrow(message);
  });

  it('starts without instances (set up in the UI)', () => {
    const c = loadConfig({});
    expect(c.pve).toEqual([]);
    expect(c.pbs).toEqual([]);
    expect(loadConfig({ MOCK: '1' }).mock).toBe(true);
  });

  it('lets the environment win over UI values, empty variables count as unset', () => {
    const merged = mergeEnv({ STALE_HOURS: '30', FOOTER_TEXT: '' }, { STALE_HOURS: '48', FOOTER_TEXT: 'aus der UI', HISTORY_DAYS: '10' });
    const c = loadConfig(merged);
    expect(c.staleHours).toBe(30);
    expect(c.footerText).toBe('aus der UI');
    expect(c.historyDays).toBe(10);
  });

  it('normalizes fingerprints', () => {
    expect(normalizeFingerprint(FP.toLowerCase())).toBe(FP);
    expect(() => normalizeFingerprint('AA:BB')).toThrow(ConfigError);
  });
});

describe('snapshot timeout', () => {
  it('defaults to 120 s and is configurable', () => {
    expect(loadConfig({ MOCK: '1' }).snapshotTimeoutMs).toBe(120_000);
    expect(loadConfig({ MOCK: '1', SNAPSHOT_TIMEOUT: '300' }).snapshotTimeoutMs).toBe(300_000);
  });
});
