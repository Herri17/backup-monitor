// Configuration from environment variables only. Secrets never leave this module
// except as ready-made Authorization headers for the API clients.

import { z } from 'zod';
import { assertTimeZone } from './schedule/tz.ts';

export interface EndpointConfig {
  url: string;
  /** SHA-256 certificate fingerprint; undefined = verify against system CAs. */
  fingerprint?: string;
}

export interface PveInstanceConfig {
  id: string;
  label: string;
  endpoints: EndpointConfig[];
  authHeader: string;
  tokenId: string;
}

export interface PbsInstanceConfig {
  id: string;
  label: string;
  endpoint: EndpointConfig;
  authHeader: string;
  tokenId: string;
}

export interface Config {
  port: number;
  host: string;
  mock: boolean;
  displayTimeZone: string;
  /** Free text in the page footer; empty = none. */
  footerText: string;
  /** Default theme id (built-in or a folder in themesDir). */
  theme: string;
  /** Folder with custom themes (usually a read-only volume). */
  themesDir: string;
  scheduleTimeZone: string;
  staleHours: number;
  staleOverrides: Map<number, number>;
  trustedProxies: string[];
  historyDays: number;
  poll: { fast: number; tasks: number; config: number; snapshots: number };
  requestTimeoutMs: number;
  snapshotTimeoutMs: number;
  maxParallel: number;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  pve: PveInstanceConfig[];
  pbs: PbsInstanceConfig[];
}

export class ConfigError extends Error {}

const intIn = (min: number, max: number, fallback: number) =>
  z.coerce.number().int().min(min).max(max).default(fallback);

const base = z.object({
  PORT: intIn(1, 65535, 8080),
  HOST: z.string().default('0.0.0.0'),
  MOCK: z.enum(['0', '1', 'true', 'false', '']).default('0'),
  // Default: the container's TZ, otherwise UTC (resolved in loadConfig).
  DISPLAY_TZ: z.string().optional(),
  SCHEDULE_TZ: z.string().optional(),
  STALE_HOURS: intIn(1, 24 * 365, 26),
  STALE_OVERRIDES: z.string().default(''),
  TRUSTED_PROXIES: z.string().default(''),
  FOOTER_TEXT: z.string().trim().max(200).default('Nur lesend.'),
  THEME: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'a-z, 0-9 und -, höchstens 40 Zeichen')
    .default('neutral'),
  THEMES_DIR: z.string().trim().min(1).default('/themes'),
  HISTORY_DAYS: intIn(1, 365, 45),
  POLL_FAST: intIn(2, 600, 10),
  POLL_TASKS: intIn(10, 3600, 60),
  POLL_CONFIG: intIn(30, 86400, 300),
  POLL_SNAPSHOTS: intIn(60, 86400, 600),
  REQUEST_TIMEOUT: intIn(1, 120, 10),
  SNAPSHOT_TIMEOUT: intIn(5, 900, 120),
  MAX_PARALLEL: intIn(1, 16, 4),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  PVE_INSTANCES: z.string().default(''),
  PBS_INSTANCES: z.string().default(''),
});

const ID = /^[a-z0-9][a-z0-9_-]*$/;

function list(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** "AA:BB:…" uppercase with colons; accepts lowercase and missing colons. */
export function normalizeFingerprint(value: string): string {
  const hex = value.replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  if (hex.length !== 64) throw new ConfigError(`Fingerprint muss SHA-256 sein (64 Hex-Zeichen), erhalten: ${hex.length}`);
  return hex.match(/.{2}/g)!.join(':');
}

function parseUrl(value: string, name: string): string {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    throw new ConfigError(`${name}: keine gültige URL: ${value}`);
  }
  if (u.protocol !== 'https:') throw new ConfigError(`${name}: nur https:// ist erlaubt`);
  return u.origin;
}

function envKey(prefix: string, id: string, field: string): string {
  return `${prefix}_${id.toUpperCase().replace(/-/g, '_')}_${field}`;
}

function required(env: NodeJS.ProcessEnv, key: string): string {
  const v = env[key]?.trim();
  if (!v) throw new ConfigError(`${key} fehlt`);
  return v;
}

function parseOverrides(value: string): Map<number, number> {
  const map = new Map<number, number>();
  for (const entry of list(value)) {
    const m = /^(\d+)\s*[=:]\s*(\d+)$/.exec(entry);
    if (!m) throw new ConfigError(`STALE_OVERRIDES: ungültiger Eintrag "${entry}" (Format VMID=Stunden)`);
    map.set(Number(m[1]), Number(m[2]));
  }
  return map;
}

function tokenId(value: string, key: string): string {
  if (!/^[^@\s]+@[^!\s]+![^\s]+$/.test(value)) throw new ConfigError(`${key}: Format user@realm!tokenname erwartet`);
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = base.safeParse(env);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new ConfigError(msg);
  }
  const b = parsed.data;
  const mock = b.MOCK === '1' || b.MOCK === 'true';

  const displayTz = b.DISPLAY_TZ?.trim() || env.TZ?.trim() || 'UTC';
  const scheduleTz = b.SCHEDULE_TZ ?? displayTz;
  for (const tz of [displayTz, scheduleTz]) {
    try {
      assertTimeZone(tz);
    } catch {
      throw new ConfigError(`Unbekannte Zeitzone: ${tz}`);
    }
  }

  const pve: PveInstanceConfig[] = [];
  const pbs: PbsInstanceConfig[] = [];

  const pveIds = list(b.PVE_INSTANCES);
  const pbsIds = list(b.PBS_INSTANCES);
  for (const id of [...pveIds, ...pbsIds]) {
    if (!ID.test(id)) throw new ConfigError(`Ungültige Instanz-ID "${id}" (a-z, 0-9, - und _)`);
  }

  if (!mock) {
    if (pveIds.length === 0 && pbsIds.length === 0) throw new ConfigError('Weder PVE_INSTANCES noch PBS_INSTANCES gesetzt');

    for (const id of pveIds) {
      const urls = list(required(env, envKey('PVE', id, 'ENDPOINTS'))).map((u) => parseUrl(u, envKey('PVE', id, 'ENDPOINTS')));
      const fps = list(env[envKey('PVE', id, 'FINGERPRINTS')]);
      if (fps.length > 0 && fps.length !== urls.length) {
        throw new ConfigError(`${envKey('PVE', id, 'FINGERPRINTS')}: ${fps.length} Fingerprints für ${urls.length} Endpunkte`);
      }
      const tid = tokenId(required(env, envKey('PVE', id, 'TOKEN_ID')), envKey('PVE', id, 'TOKEN_ID'));
      const secret = required(env, envKey('PVE', id, 'TOKEN_SECRET'));
      pve.push({
        id,
        label: env[envKey('PVE', id, 'LABEL')]?.trim() || id,
        endpoints: urls.map((url, i) => (fps[i] ? { url, fingerprint: normalizeFingerprint(fps[i]!) } : { url })),
        authHeader: `PVEAPIToken=${tid}=${secret}`,
        tokenId: tid,
      });
    }

    for (const id of pbsIds) {
      const url = parseUrl(required(env, envKey('PBS', id, 'ENDPOINT')), envKey('PBS', id, 'ENDPOINT'));
      const fp = env[envKey('PBS', id, 'FINGERPRINT')]?.trim();
      const tid = tokenId(required(env, envKey('PBS', id, 'TOKEN_ID')), envKey('PBS', id, 'TOKEN_ID'));
      const secret = required(env, envKey('PBS', id, 'TOKEN_SECRET'));
      pbs.push({
        id,
        label: env[envKey('PBS', id, 'LABEL')]?.trim() || id,
        endpoint: fp ? { url, fingerprint: normalizeFingerprint(fp) } : { url },
        authHeader: `PBSAPIToken=${tid}:${secret}`,
        tokenId: tid,
      });
    }
  }

  return {
    port: b.PORT,
    host: b.HOST,
    mock,
    displayTimeZone: displayTz,
    footerText: b.FOOTER_TEXT,
    theme: b.THEME,
    themesDir: b.THEMES_DIR,
    scheduleTimeZone: scheduleTz,
    staleHours: b.STALE_HOURS,
    staleOverrides: parseOverrides(b.STALE_OVERRIDES),
    trustedProxies: list(b.TRUSTED_PROXIES),
    historyDays: b.HISTORY_DAYS,
    poll: { fast: b.POLL_FAST, tasks: b.POLL_TASKS, config: b.POLL_CONFIG, snapshots: b.POLL_SNAPSHOTS },
    requestTimeoutMs: b.REQUEST_TIMEOUT * 1000,
    snapshotTimeoutMs: b.SNAPSHOT_TIMEOUT * 1000,
    maxParallel: b.MAX_PARALLEL,
    logLevel: b.LOG_LEVEL,
    pve,
    pbs,
  };
}
