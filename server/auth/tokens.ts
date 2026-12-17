// API tokens for scripts, dashboards and Prometheus: "Authorization: Bearer bmt_<id>_<secret>".
//   read   every GET endpoint (status, jobs, guests, metrics …)
//   admin  additionally changes: settings, notifications, refresh
// The token is shown once when created; settings.json keeps only its SHA-256.
// The secret has 256 bits, so a plain hash is enough (no slow KDF needed).
// Tokens cannot manage tokens or users; that needs a browser session.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { ApiTokenInfo } from '../../shared/types.ts';
import type { SettingsStore, StoredToken, TokenRole } from '../settings.ts';

const TOKEN = /^bmt_([0-9a-f]{8})_([A-Za-z0-9_-]{43})$/;
const NAME = /^[\p{L}\p{N} ._@()/-]{1,60}$/u;
/** lastUsed is written at most this often per token (seconds). */
const TOUCH_EVERY = 3600;

export class TokenError extends Error {
  readonly status: 400 | 404 | 409 | 500;
  constructor(message: string, status: 400 | 404 | 409 | 500 = 400) {
    super(message);
    this.status = status;
  }
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function tokenInfo(t: StoredToken): ApiTokenInfo {
  return {
    id: t.id,
    name: t.name,
    role: t.role,
    created: t.created,
    ...(t.expires !== undefined ? { expires: t.expires } : {}),
    ...(t.lastUsed !== undefined ? { lastUsed: t.lastUsed } : {}),
  };
}

export class Tokens {
  private readonly store: SettingsStore;
  private readonly now: () => number;
  /** Last use seen in memory; written to settings.json at most once per hour. */
  private readonly used = new Map<string, number>();

  constructor(store: SettingsStore, now: () => number) {
    this.store = store;
    this.now = now;
  }

  list(): ApiTokenInfo[] {
    return this.store.get().apiTokens.map((t) => tokenInfo({ ...t, ...(this.used.has(t.id) ? { lastUsed: this.used.get(t.id)! } : {}) }));
  }

  create(name: unknown, role: unknown, expiresDays: unknown): { token: string; info: ApiTokenInfo } {
    if (typeof name !== 'string' || !NAME.test(name.trim())) throw new TokenError('Name: 1–60 Zeichen (Buchstaben, Ziffern, Leerzeichen, . _ - @ ( ) /)');
    if (role !== 'read' && role !== 'admin') throw new TokenError('Recht: read oder admin');
    let expires: number | undefined;
    if (expiresDays !== undefined && expiresDays !== null && expiresDays !== '' && expiresDays !== 0) {
      const d = Number(expiresDays);
      if (!Number.isInteger(d) || d < 1 || d > 3650) throw new TokenError('Gültigkeit: 1–3650 Tage oder leer für unbegrenzt');
      expires = this.now() + d * 86400;
    }
    const tokens = this.store.get().apiTokens;
    if (tokens.some((t) => t.name === name.trim())) throw new TokenError('Ein Token mit diesem Namen gibt es schon.', 409);
    if (tokens.length >= 100) throw new TokenError('Höchstens 100 Tokens.', 409);
    let id: string;
    do id = randomBytes(4).toString('hex');
    while (tokens.some((t) => t.id === id));
    const token = `bmt_${id}_${randomBytes(32).toString('base64url')}`;
    const stored: StoredToken = { id, name: name.trim(), role: role as TokenRole, hash: sha256(token), created: this.now(), ...(expires ? { expires } : {}) };
    this.save([...tokens, stored]);
    return { token, info: tokenInfo(stored) };
  }

  revoke(id: string): void {
    const tokens = this.store.get().apiTokens;
    if (!tokens.some((t) => t.id === id)) throw new TokenError('Unbekannter Token', 404);
    this.used.delete(id);
    this.save(tokens.filter((t) => t.id !== id));
  }

  /** The stored token for a bearer value, or undefined (unknown, wrong secret, expired). */
  verify(value: string): StoredToken | undefined {
    const m = TOKEN.exec(value);
    if (!m) return undefined;
    const t = this.store.get().apiTokens.find((x) => x.id === m[1]);
    if (!t) return undefined;
    const a = Buffer.from(sha256(value), 'hex');
    if (!timingSafeEqual(a, Buffer.from(t.hash, 'hex'))) return undefined;
    const now = this.now();
    if (t.expires !== undefined && t.expires <= now) return undefined;
    this.touch(t, now);
    return t;
  }

  private touch(t: StoredToken, now: number): void {
    this.used.set(t.id, now);
    if (t.lastUsed !== undefined && now - t.lastUsed < TOUCH_EVERY) return;
    try {
      this.store.set({ apiTokens: this.store.get().apiTokens.map((x) => (x.id === t.id ? { ...x, lastUsed: now } : x)) });
    } catch {
      /* DATA_DIR read-only: keep it in memory */
    }
  }

  private save(tokens: StoredToken[]): void {
    try {
      this.store.set({ apiTokens: tokens });
    } catch {
      throw new TokenError(`${this.store.dir} ist nicht beschreibbar (Volume für DATA_DIR einhängen).`, 500);
    }
  }
}
