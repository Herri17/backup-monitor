// Read-only JSON client for the PVE/PBS REST API (/api2/json) with
// - failover between several endpoints (PVE cluster nodes),
// - a per-instance concurrency limit,
// - timeouts and readable German error messages.
// Only GET is implemented on purpose.

import { request, type Agent } from 'undici';
import type { EndpointConfig } from '../config.ts';
import { createAgent, FingerprintMismatchError } from './tls.ts';

export class ApiError extends Error {
  readonly status: number | undefined;
  readonly retryable: boolean;
  constructor(message: string, status: number | undefined, retryable: boolean) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.retryable = retryable;
  }
}

export interface ApiResult<T> {
  data: T;
  total?: number;
}

export type Query = Record<string, string | number | boolean | undefined>;

export interface RequestOptions {
  /** Overrides the client timeout for slow endpoints (e.g. snapshot lists on NFS). */
  timeoutMs?: number;
}

class Semaphore {
  private active = 0;
  private readonly queue: (() => void)[] = [];
  private readonly max: number;
  constructor(max: number) {
    this.max = max;
  }
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((r) => this.queue.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
}

interface Target {
  url: string;
  agent: Agent;
}

export interface ApiClientOptions {
  name: string;
  endpoints: EndpointConfig[];
  authHeader: string;
  timeoutMs: number;
  maxParallel: number;
}

export class ApiClient {
  readonly name: string;
  private readonly targets: Target[];
  private readonly authHeader: string;
  private readonly timeoutMs: number;
  private readonly sem: Semaphore;
  private preferred = 0;

  constructor(opts: ApiClientOptions) {
    this.name = opts.name;
    this.authHeader = opts.authHeader;
    this.timeoutMs = opts.timeoutMs;
    this.sem = new Semaphore(opts.maxParallel);
    this.targets = opts.endpoints.map((e) => ({ url: e.url, agent: createAgent(e.fingerprint, opts.timeoutMs) }));
  }

  /** Endpoint that answered last. */
  get endpoint(): string {
    return this.targets[this.preferred]?.url ?? '';
  }

  async get<T>(path: string, query?: Query, opts?: RequestOptions): Promise<ApiResult<T>> {
    return this.sem.run(() => this.withFailover<T>(path, query, opts?.timeoutMs ?? this.timeoutMs));
  }

  private async withFailover<T>(path: string, query: Query | undefined, timeoutMs: number): Promise<ApiResult<T>> {
    let lastError: unknown;
    for (let i = 0; i < this.targets.length; i++) {
      const idx = (this.preferred + i) % this.targets.length;
      try {
        const result = await this.once<T>(this.targets[idx]!, path, query, timeoutMs);
        this.preferred = idx;
        return result;
      } catch (e) {
        lastError = e;
        if (e instanceof ApiError && !e.retryable) throw e;
      }
    }
    throw lastError instanceof Error ? lastError : new ApiError(String(lastError), undefined, true);
  }

  private async once<T>(target: Target, path: string, query: Query | undefined, timeoutMs: number): Promise<ApiResult<T>> {
    const url = new URL('/api2/json' + path, target.url);
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined) url.searchParams.set(k, typeof v === 'boolean' ? (v ? '1' : '0') : String(v));
    }
    let res;
    try {
      res = await request(url, {
        method: 'GET',
        dispatcher: target.agent,
        headersTimeout: timeoutMs,
        bodyTimeout: timeoutMs,
        headers: { authorization: this.authHeader, accept: 'application/json' },
      });
    } catch (e) {
      throw new ApiError(describeNetworkError(e, target.url, timeoutMs), undefined, true);
    }
    const text = await res.body.text();
    if (res.statusCode >= 400) {
      throw new ApiError(describeHttpError(res.statusCode, path, text), res.statusCode, res.statusCode >= 500);
    }
    let body: { data?: T; total?: number };
    try {
      body = JSON.parse(text) as { data?: T; total?: number };
    } catch {
      throw new ApiError(`Ungültige Antwort von ${path}`, res.statusCode, true);
    }
    return body.total === undefined ? { data: body.data as T } : { data: body.data as T, total: Number(body.total) };
  }
}

function describeNetworkError(e: unknown, url: string, timeoutMs: number): string {
  if (e instanceof FingerprintMismatchError) return e.message;
  const err = e as { code?: string; cause?: { code?: string; message?: string }; message?: string };
  const code = err.code ?? err.cause?.code;
  if (err.cause instanceof FingerprintMismatchError) return err.cause.message;
  switch (code) {
    case 'ECONNREFUSED':
      return `${url} verweigert die Verbindung`;
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return `${url} ist nicht erreichbar`;
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return `${url}: Name nicht auflösbar`;
    case 'UND_ERR_CONNECT_TIMEOUT':
    case 'UND_ERR_HEADERS_TIMEOUT':
    case 'UND_ERR_BODY_TIMEOUT':
    case 'ETIMEDOUT':
      return `${url} antwortet nicht innerhalb von ${Math.round(timeoutMs / 1000)} s`;
    default:
      return `${url}: ${err.cause?.message ?? err.message ?? 'Verbindungsfehler'}`;
  }
}

function describeHttpError(status: number, path: string, body: string): string {
  if (status === 401) return 'Token abgelehnt (401). Token-ID und Secret prüfen.';
  if (status === 403) return `Keine Berechtigung für ${path} (403). Rechte des Tokens prüfen.`;
  if (status === 595 || status === 596) return `Node nicht erreichbar (${status})`;
  let detail = '';
  try {
    const parsed = JSON.parse(body) as { message?: string; errors?: Record<string, string> };
    detail = parsed.message ?? (parsed.errors ? Object.values(parsed.errors).join(', ') : '');
  } catch {
    // not JSON (e.g. an HTML page: wrong port or not a Proxmox host): text only, short
    const text = body.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>?/g, ' ').replace(/\s+/g, ' ').trim();
    detail = /<html|<!doctype/i.test(body) ? `HTML-Seite statt Proxmox-API${text ? ` (${text.slice(0, 80)})` : ''}` : text.slice(0, 200);
  }
  return `HTTP ${status} bei ${path}${detail ? `: ${detail.trim()}` : ''}`;
}
