// IP helpers for TRUSTED_PROXIES and the first-run setup.

import { isIP } from 'node:net';

export function normalizeIp(ip: string | undefined): string {
  if (!ip) return '';
  let v = ip.trim();
  if (v.startsWith('[')) v = v.slice(1, v.indexOf(']') > 0 ? v.indexOf(']') : undefined);
  if (v.toLowerCase().startsWith('::ffff:') && isIP(v.slice(7)) === 4) v = v.slice(7);
  // "192.0.2.1:1234" from X-Forwarded-For of some proxies
  const m = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(v);
  if (m) v = m[1]!;
  return v.toLowerCase();
}

export const isLoopback = (ip: string) => ip === '::1' || /^127\./.test(ip);

/** Loopback, RFC 1918, link-local, CGNAT and IPv6 ULA/link-local. */
export function isPrivate(ip: string): boolean {
  const v = normalizeIp(ip);
  const kind = isIP(v);
  if (kind === 4) {
    const [a, b] = v.split('.').map(Number) as [number, number];
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  if (kind === 6) return v === '::1' || /^f[cd][0-9a-f]{2}:/.test(v) || /^fe[89ab][0-9a-f]:/.test(v);
  return false;
}

/**
 * Address of the client behind trusted proxies. X-Forwarded-For is read from
 * the right (each proxy appends what it saw) up to the first address that is
 * not a trusted proxy; everything left of it is the client's own claim.
 */
export function clientAddress(socketIp: string, forwardedFor: string | undefined, trusted: string[]): string {
  const known = new Set(trusted.map(normalizeIp));
  let ip = normalizeIp(socketIp);
  for (const part of (forwardedFor ?? '').split(',').reverse()) {
    if (!known.has(ip)) break;
    const next = normalizeIp(part);
    if (!isIP(next)) break;
    ip = next;
  }
  return ip;
}

/** All client addresses a request names in proxy headers (each hop). */
export function forwardedChain(header: (name: string) => string | undefined): string[] {
  const out: string[] = [];
  for (const part of (header('x-forwarded-for') ?? '').split(',')) if (part.trim()) out.push(normalizeIp(part));
  const real = header('x-real-ip');
  if (real?.trim()) out.push(normalizeIp(real));
  for (const m of (header('forwarded') ?? '').matchAll(/for="?\[?([^\]";,]+)/gi)) out.push(normalizeIp(m[1]));
  return out;
}
