// Persistent settings in DATA_DIR/settings.json, written by the UI (admins)
// and the CLI (server/cli.ts):
//   values   configuration set in the UI, same keys as the environment variables
//   secrets  the same for secret keys, encrypted with AES-256-GCM
//   users    local users (scrypt hashes) with role admin or viewer
// Environment variables always win over values from this file (see config.ts).
// Read with a short cache, so a change from the CLI applies within a second.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { chmodSync, copyFileSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { log } from './log.ts';

export type Role = 'admin' | 'viewer';

export interface StoredUser {
  name: string;
  /** scrypt hash, see auth/password.ts */
  hash: string;
  role: Role;
}

export type TokenRole = 'read' | 'admin';

/** API token (Authorization: Bearer bmt_<id>_<secret>). Only the SHA-256 of the full token is stored. */
export interface StoredToken {
  id: string;
  name: string;
  role: TokenRole;
  hash: string;
  created: number;
  expires?: number;
  lastUsed?: number;
}

export interface Settings {
  /** Local login (user + password) allowed. Only effective when OIDC is configured. */
  localLoginEnabled: boolean;
  values: Record<string, string>;
  /** Encrypted values ("v1.<iv>.<tag>.<data>", base64url). */
  secrets: Record<string, string>;
  users: StoredUser[];
  apiTokens: StoredToken[];
  /** Notification channels and rules; validated in notify/config.ts. */
  notifications: unknown;
}

export const USER_NAME = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,63}$/;

const empty = (): Settings => ({ localLoginEnabled: true, values: {}, secrets: {}, users: [], apiTokens: [], notifications: undefined });

function tokens(v: unknown): StoredToken[] {
  if (!Array.isArray(v)) return [];
  const out: StoredToken[] = [];
  for (const t of v as Partial<StoredToken>[]) {
    if (typeof t?.id !== 'string' || !/^[0-9a-f]{8}$/.test(t.id) || typeof t.hash !== 'string' || !/^[0-9a-f]{64}$/.test(t.hash)) continue;
    if (out.some((o) => o.id === t.id)) continue;
    out.push({
      id: t.id,
      name: typeof t.name === 'string' ? t.name.slice(0, 60) : t.id,
      role: t.role === 'admin' ? 'admin' : 'read',
      hash: t.hash,
      created: typeof t.created === 'number' ? t.created : 0,
      ...(typeof t.expires === 'number' ? { expires: t.expires } : {}),
      ...(typeof t.lastUsed === 'number' ? { lastUsed: t.lastUsed } : {}),
    });
  }
  return out;
}

function strings(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (v && typeof v === 'object') {
    for (const [k, s] of Object.entries(v)) if (/^[A-Z][A-Z0-9_]*$/.test(k) && typeof s === 'string') out[k] = s;
  }
  return out;
}

function users(v: unknown): StoredUser[] {
  if (!Array.isArray(v)) return [];
  const out: StoredUser[] = [];
  for (const u of v as Partial<StoredUser>[]) {
    if (typeof u?.name !== 'string' || !USER_NAME.test(u.name) || typeof u.hash !== 'string') continue;
    if (out.some((o) => o.name === u.name)) continue;
    out.push({ name: u.name, hash: u.hash, role: u.role === 'viewer' ? 'viewer' : 'admin' });
  }
  return out;
}

/** Parses settings.json; unknown fields are dropped, v1 files (only the switch) are read as well. */
export function parseSettings(raw: unknown): Settings {
  const s = empty();
  if (!raw || typeof raw !== 'object') return s;
  const r = raw as Record<string, unknown>;
  if (typeof r.localLoginEnabled === 'boolean') s.localLoginEnabled = r.localLoginEnabled;
  s.values = strings(r.values);
  s.secrets = strings(r.secrets);
  s.users = users(r.users);
  s.apiTokens = tokens(r.apiTokens);
  if (r.notifications && typeof r.notifications === 'object') s.notifications = r.notifications;
  return s;
}

export class SettingsStore {
  readonly file: string;
  readonly dir: string;
  private cache: { at: number; mtime: number; value: Settings; broken: boolean } | undefined;
  private readonly now: () => number;
  private key: Buffer | undefined;
  private readonly keySecret: string | undefined;

  /** keySecret: SETTINGS_KEY (any length ≥ 32); otherwise DATA_DIR/settings.key is used. */
  constructor(dir: string, opts: { now?: () => number; keySecret?: string } = {}) {
    this.dir = dir;
    this.file = join(dir, 'settings.json');
    this.now = opts.now ?? Date.now;
    this.keySecret = opts.keySecret;
  }

  get(): Settings {
    const t = this.now();
    if (this.cache && t - this.cache.at < 1000) return this.cache.value;
    let mtime = 0;
    let broken = false;
    try {
      mtime = statSync(this.file).mtimeMs;
    } catch (e) {
      // no file yet: defaults; any other error: the file may exist, see broken()
      broken = (e as NodeJS.ErrnoException).code !== 'ENOENT';
    }
    if (this.cache && this.cache.mtime === mtime && this.cache.broken === broken) {
      this.cache.at = t;
      return this.cache.value;
    }
    let value = empty();
    if (mtime) {
      try {
        const raw = JSON.parse(readFileSync(this.file, 'utf8')) as unknown;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('kein JSON-Objekt');
        value = parseSettings(raw);
      } catch (e) {
        broken = true;
        // no parser message: it can quote parts of the file
        log.error('settings.json unlesbar, nutze Standardwerte', { error: e instanceof SyntaxError ? 'kein gültiges JSON' : String(e) });
      }
    }
    this.cache = { at: t, mtime, value, broken };
    return value;
  }

  /**
   * settings.json exists but cannot be read, so users and access rules are
   * unknown. Must never be treated like a fresh installation.
   */
  broken(): boolean {
    this.get();
    return this.cache?.broken ?? false;
  }

  /** Writes atomically (mode 600). Throws if DATA_DIR is not writable. An unreadable file is kept as settings.json.defekt. */
  set(patch: Partial<Settings>): Settings {
    const value: Settings = { ...this.get(), ...patch };
    mkdirSync(this.dir, { recursive: true });
    if (this.broken()) {
      copyFileSync(this.file, `${this.file}.defekt`);
      chmodSync(`${this.file}.defekt`, 0o600);
    }
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
    renameSync(tmp, this.file);
    this.cache = undefined;
    return value;
  }

  writable(): boolean {
    try {
      mkdirSync(this.dir, { recursive: true });
      const probe = join(this.dir, `.probe-${process.pid}`);
      writeFileSync(probe, '');
      unlinkSync(probe);
      return true;
    } catch {
      return false;
    }
  }

  // ---- secrets ----

  private secretKey(create: boolean): Buffer | undefined {
    if (this.key) return this.key;
    if (this.keySecret) return (this.key = createHash('sha256').update(this.keySecret).digest());
    const file = join(this.dir, 'settings.key');
    try {
      const hex = readFileSync(file, 'utf8').trim();
      if (/^[0-9a-f]{64}$/.test(hex)) return (this.key = Buffer.from(hex, 'hex'));
    } catch {
      /* create below */
    }
    if (!create) return undefined;
    const key = randomBytes(32);
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(file, key.toString('hex') + '\n', { mode: 0o600, flag: 'wx' });
    chmodSync(file, 0o600);
    return (this.key = key);
  }

  encrypt(plain: string): string {
    const key = this.secretKey(true)!;
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), data.toString('base64url')].join('.');
  }

  /** undefined if the key is missing or the value was not encrypted with it. */
  decrypt(blob: string): string | undefined {
    const [v, iv, tag, data] = blob.split('.');
    const key = this.secretKey(false);
    if (v !== 'v1' || !iv || !tag || data === undefined || !key) return undefined;
    try {
      const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
      d.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8');
    } catch {
      return undefined;
    }
  }

  /** values + decrypted secrets as one env-like map. Undecryptable secrets are left out (and logged). */
  overlay(): Record<string, string> {
    const s = this.get();
    const out: Record<string, string> = { ...s.values };
    for (const [k, blob] of Object.entries(s.secrets)) {
      const plain = this.decrypt(blob);
      if (plain === undefined) log.warn(`Gespeichertes Secret ${k} nicht entschlüsselbar (settings.key/SETTINGS_KEY geändert?)`);
      else out[k] = plain;
    }
    return out;
  }
}

/**
 * Session key: SESSION_SECRET if set, otherwise DATA_DIR/session.key (created
 * once, mode 600). Without a writable DATA_DIR the key lives only in memory and
 * every restart logs everybody out.
 */
export function sessionKey(dataDir: string, secret: string | undefined): Buffer {
  if (secret) return Buffer.from(secret, 'utf8');
  const file = join(dataDir, 'session.key');
  try {
    const hex = readFileSync(file, 'utf8').trim();
    if (/^[0-9a-f]{64}$/.test(hex)) return Buffer.from(hex, 'hex');
  } catch {
    /* create below */
  }
  const key = randomBytes(32);
  try {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(file, key.toString('hex') + '\n', { mode: 0o600, flag: 'w' });
    chmodSync(file, 0o600);
  } catch {
    log.warn(`${dataDir} ist nicht beschreibbar: Sitzungen gelten nur bis zum Neustart (Volume für DATA_DIR einhängen oder SESSION_SECRET setzen)`);
  }
  return key;
}
