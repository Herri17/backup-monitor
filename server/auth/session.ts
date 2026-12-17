// Stateless sessions: a signed cookie (HMAC-SHA256). Nothing is stored on the
// server; changing the key (SESSION_SECRET or DATA_DIR/session.key) logs
// everybody out.

import { createHmac, timingSafeEqual } from 'node:crypto';

export type AuthMethod = 'local' | 'oidc';

export interface Session {
  /** user name (local) or OIDC username claim */
  user: string;
  admin: boolean;
  method: AuthMethod;
  /** expiry, unix seconds */
  exp: number;
  /** local users: fingerprint of the password hash, so a new password ends old sessions */
  pv?: string;
}

const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url');

export function signValue(value: unknown, key: Buffer): string {
  const body = b64(JSON.stringify(value));
  const mac = createHmac('sha256', key).update(body).digest('base64url');
  return `${body}.${mac}`;
}

export function verifyValue<T>(token: string | undefined, key: Buffer): T | undefined {
  if (!token || token.length > 4096) return undefined;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return undefined;
  const body = token.slice(0, dot);
  const mac = Buffer.from(token.slice(dot + 1), 'base64url');
  const expected = createHmac('sha256', key).update(body).digest();
  if (mac.length !== expected.length || !timingSafeEqual(mac, expected)) return undefined;
  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T;
  } catch {
    return undefined;
  }
}

export function readSession(token: string | undefined, key: Buffer, now: number): Session | undefined {
  const s = verifyValue<Partial<Session>>(token, key);
  if (!s || typeof s.user !== 'string' || typeof s.exp !== 'number' || s.exp <= now) return undefined;
  if (s.method !== 'local' && s.method !== 'oidc') return undefined;
  const out: Session = { user: s.user, admin: s.admin === true, method: s.method, exp: s.exp };
  if (typeof s.pv === 'string') out.pv = s.pv;
  return out;
}
