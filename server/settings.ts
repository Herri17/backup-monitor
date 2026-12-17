// Small persistent settings in DATA_DIR/settings.json, written by the UI
// (admins) and by the CLI (server/cli.ts). Read with a short cache, so a
// change from the CLI applies to the running server within a second.

import { chmodSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { log } from './log.ts';

export interface Settings {
  /** Local login (user + password) allowed. Only effective when OIDC is configured. */
  localLoginEnabled: boolean;
}

const DEFAULTS: Settings = { localLoginEnabled: true };

export class SettingsStore {
  readonly file: string;
  private cache: { at: number; mtime: number; value: Settings } | undefined;
  private readonly dir: string;
  private readonly now: () => number;

  constructor(dir: string, now: () => number = Date.now) {
    this.dir = dir;
    this.file = join(dir, 'settings.json');
    this.now = now;
  }

  get(): Settings {
    const t = this.now();
    if (this.cache && t - this.cache.at < 1000) return this.cache.value;
    let mtime = 0;
    try {
      mtime = statSync(this.file).mtimeMs;
    } catch {
      /* no file yet: defaults */
    }
    if (this.cache && this.cache.mtime === mtime) {
      this.cache.at = t;
      return this.cache.value;
    }
    let value = { ...DEFAULTS };
    if (mtime) {
      try {
        const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<Settings>;
        if (typeof raw.localLoginEnabled === 'boolean') value.localLoginEnabled = raw.localLoginEnabled;
      } catch (e) {
        log.warn('settings.json unlesbar, nutze Standardwerte', { error: String(e) });
        value = { ...DEFAULTS };
      }
    }
    this.cache = { at: t, mtime, value };
    return value;
  }

  /** Writes atomically. Throws if DATA_DIR is not writable. */
  set(patch: Partial<Settings>): Settings {
    const value = { ...this.get(), ...patch };
    mkdirSync(this.dir, { recursive: true });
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
