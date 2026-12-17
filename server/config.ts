// Configuration from environment variables, overlaid on the values saved in the
// UI (DATA_DIR/settings.json, see settings.ts): a variable that is set in the
// environment always wins. Secrets never leave this module except as
// ready-made Authorization headers for the API clients.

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

export interface LocalAuthConfig {
  user: string;
  /** scrypt hash from `node server/cli.ts hash-password`. */
  passwordHash: string;
}

export interface OidcConfig {
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** PUBLIC_URL + /auth/oidc/callback */
  redirectUri: string;
  scopes: string;
  /** Button text: "Anmelden mit <label>". */
  label: string;
  usernameClaim: string;
  groupsClaim: string;
  /** Empty = every user of the provider may log in. */
  allowedGroups: string[];
  /** Empty = every OIDC user is an admin. */
  adminGroups: string[];
}

export interface AuthConfig {
  local?: LocalAuthConfig;
  oidc?: OidcConfig;
  sessionDays: number;
  /** Fixed key (≥ 32 characters); otherwise generated and kept in DATA_DIR. */
  sessionSecret?: string;
  cookieSecure: boolean;
  /** Public base URL (https://monitor.example.com), required for OIDC. */
  publicUrl?: string;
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
  /** Writable folder for settings (local login on/off) and the session key. */
  dataDir: string;
  auth: AuthConfig;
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
  DATA_DIR: z.string().trim().min(1).default('/data'),
  AUTH_LOCAL_USER: z.string().trim().max(64).optional(),
  AUTH_LOCAL_PASSWORD_HASH: z.string().trim().optional(),
  OIDC_ISSUER: z.string().trim().optional(),
  OIDC_CLIENT_ID: z.string().trim().optional(),
  OIDC_CLIENT_SECRET: z.string().trim().optional(),
  OIDC_SCOPES: z.string().trim().default('openid profile email'),
  OIDC_LABEL: z.string().trim().max(40).default('SSO'),
  OIDC_USERNAME_CLAIM: z.string().trim().default('preferred_username'),
  OIDC_GROUPS_CLAIM: z.string().trim().default('groups'),
  OIDC_ALLOWED_GROUPS: z.string().default(''),
  OIDC_ADMIN_GROUPS: z.string().default(''),
  PUBLIC_URL: z.string().trim().optional(),
  SESSION_DAYS: intIn(1, 365, 7),
  SESSION_SECRET: z.string().trim().optional(),
  COOKIE_SECURE: z.enum(['auto', 'true', 'false']).default('auto'),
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

function parseAuth(b: z.infer<typeof base>): AuthConfig {
  const auth: AuthConfig = { sessionDays: b.SESSION_DAYS, cookieSecure: false };

  if (b.AUTH_LOCAL_USER || b.AUTH_LOCAL_PASSWORD_HASH) {
    if (!b.AUTH_LOCAL_USER || !b.AUTH_LOCAL_PASSWORD_HASH) {
      throw new ConfigError('AUTH_LOCAL_USER und AUTH_LOCAL_PASSWORD_HASH nur zusammen setzen');
    }
    if (!/^scrypt\$\d+\$\d+\$\d+\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/.test(b.AUTH_LOCAL_PASSWORD_HASH)) {
      throw new ConfigError('AUTH_LOCAL_PASSWORD_HASH: kein gültiger Hash (erzeugen mit: node server/cli.ts hash-password)');
    }
    auth.local = { user: b.AUTH_LOCAL_USER, passwordHash: b.AUTH_LOCAL_PASSWORD_HASH };
  }

  if (b.PUBLIC_URL) {
    let u: URL;
    try {
      u = new URL(b.PUBLIC_URL);
    } catch {
      throw new ConfigError(`PUBLIC_URL: keine gültige URL: ${b.PUBLIC_URL}`);
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new ConfigError('PUBLIC_URL: nur http(s)://');
    auth.publicUrl = u.origin + u.pathname.replace(/\/+$/, '');
  }

  const oidcVars = [b.OIDC_ISSUER, b.OIDC_CLIENT_ID, b.OIDC_CLIENT_SECRET];
  if (oidcVars.some(Boolean)) {
    if (!oidcVars.every(Boolean)) throw new ConfigError('OIDC_ISSUER, OIDC_CLIENT_ID und OIDC_CLIENT_SECRET nur zusammen setzen');
    if (!auth.publicUrl) throw new ConfigError('OIDC braucht PUBLIC_URL (öffentliche Adresse des Monitors)');
    let issuer: URL;
    try {
      issuer = new URL(b.OIDC_ISSUER!);
    } catch {
      throw new ConfigError(`OIDC_ISSUER: keine gültige URL: ${b.OIDC_ISSUER}`);
    }
    if (issuer.protocol !== 'https:') throw new ConfigError('OIDC_ISSUER: nur https:// ist erlaubt');
    if (!b.OIDC_SCOPES.split(/\s+/).includes('openid')) throw new ConfigError('OIDC_SCOPES muss "openid" enthalten');
    auth.oidc = {
      issuer: issuer.href,
      clientId: b.OIDC_CLIENT_ID!,
      clientSecret: b.OIDC_CLIENT_SECRET!,
      redirectUri: `${auth.publicUrl}/auth/oidc/callback`,
      scopes: b.OIDC_SCOPES,
      label: b.OIDC_LABEL,
      usernameClaim: b.OIDC_USERNAME_CLAIM,
      groupsClaim: b.OIDC_GROUPS_CLAIM,
      allowedGroups: list(b.OIDC_ALLOWED_GROUPS),
      adminGroups: list(b.OIDC_ADMIN_GROUPS),
    };
  }

  if (b.SESSION_SECRET) {
    if (b.SESSION_SECRET.length < 32) throw new ConfigError('SESSION_SECRET: mindestens 32 Zeichen');
    auth.sessionSecret = b.SESSION_SECRET;
  }
  auth.cookieSecure = b.COOKIE_SECURE === 'auto' ? auth.publicUrl?.startsWith('https:') === true : b.COOKIE_SECURE === 'true';
  return auth;
}

/**
 * Variables from the environment that count as set. Empty values count as not
 * set, so an empty line in a .env template does not lock the field in the UI.
 */
export function setEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && v !== '') out[k] = v;
  return out;
}

/** UI values (overlay) with the environment on top. */
export function mergeEnv(env: NodeJS.ProcessEnv, overlay: Record<string, string>): NodeJS.ProcessEnv {
  return { ...overlay, ...setEnv(env) };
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

  // No instance is fine: a fresh installation is set up in the UI.
  if (!mock) {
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
    dataDir: b.DATA_DIR,
    auth: parseAuth(b),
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
