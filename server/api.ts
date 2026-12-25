// HTTP layer: read-only JSON API plus the static frontend.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getConnInfo } from '@hono/node-server/conninfo';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { etag } from 'hono/etag';
import { JOB_KINDS, type JobKind, type RunState } from '../shared/types.ts';
import type { Config } from './config.ts';
import { log } from './log.ts';
import { LookupError, type Service } from './service.ts';
import type { Themes } from './themes.ts';
import { apiPath, type Auth } from './auth/auth.ts';
import { isLoopback, normalizeIp } from './net.ts';

const STATES: RunState[] = ['running', 'ok', 'warning', 'error', 'unknown'];
const MAX_JSON = 1024 * 1024;

function csv<T extends string>(value: string | undefined, allowed: readonly T[]): T[] | undefined {
  if (!value) return undefined;
  const list = value.split(',').filter((v): v is T => (allowed as readonly string[]).includes(v));
  return list.length ? list : undefined;
}

function int(value: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

/** A route under /api and under its documented, stable name /api/v1. */
export const v = (path: string): string[] => [path, path.replace(/^\/api\//, '/api/v1/')];

/** Extra routes registered before the /api/* catch-all (settings page). */
export type ApiExtension = (app: Hono, clientIp: (c: Context) => string) => void;

export function createApp(config: Config, service: Service, staticDir: string, themes: Themes, auth: Auth, extend?: ApiExtension): Hono {
  const app = new Hono();

  const clientIp = (c: Context): string => auth.clientIp(c);

  // Only the reverse proxy (with its own login) and loopback may talk to us,
  // otherwise that login could be bypassed via http://<host-ip>:8080.
  // API clients with a valid token may also connect directly (dashboards, Prometheus).
  app.use('*', async (c, next) => {
    if (apiPath(c.req.path) === '/api/health') return next();
    if (config.trustedProxies.length === 0) return next();
    const ip = normalizeIp(getConnInfo(c).remote.address);
    if (isLoopback(ip) || config.trustedProxies.includes(ip)) return next();
    if ((c.req.path.startsWith('/api/') || c.req.path === '/metrics') && auth.token(c)) return next();
    log.debug('Zugriff abgewiesen', { ip, path: c.req.path });
    return c.text('Zugriff nur über den Reverse Proxy.', 403);
  });

  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Frame-Options', 'DENY');
    c.header(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
  });

  // Request bodies are read into memory, partly before any login (login, setup).
  // Theme uploads have their own, larger limit.
  const jsonLimit = bodyLimit({ maxSize: MAX_JSON, onError: (c) => c.json({ error: 'Anfrage zu groß' }, 413) });
  app.use('/api/*', (c, next) => (apiPath(c.req.path) === '/api/themes/upload' ? next() : jsonLimit(c, next)));

  // Own login (optional): session required for /api/* except health, themes and login.
  app.use('*', auth.middleware());

  app.use('/api/*', etag());
  app.use('/api/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-cache');
  });

  // Shown in the footer. The proxy header only counts in proxy mode (trusted proxy in front).
  const user = (c: Context): string | undefined => auth.principal(c)?.user;

  const handle = async <T>(c: Context, fn: () => T | Promise<T>) => {
    try {
      return c.json(await fn());
    } catch (e) {
      if (e instanceof LookupError) return c.json({ error: e.message }, e.status);
      log.error('API-Fehler', { path: c.req.path, error: e instanceof Error ? e.message : String(e) });
      return c.json({ error: 'Interner Fehler' }, 500);
    }
  };

  app.on('GET', v('/api/health'), (c) => c.json({ ok: true }));

  app.on('GET', v('/api/themes'), (c) => c.json(themes.list()));

  auth.register(app, clientIp);
  extend?.(app, clientIp);

  app.on('GET', v('/api/status'), (c) => handle(c, () => service.status(user(c))));

  app.on('GET', v('/api/jobs'), (c) =>
    handle(c, () => {
      const m = service.model();
      return { generatedAt: m.generatedAt, jobs: m.jobs, running: m.running, datastores: m.datastores };
    }),
  );

  app.on('GET', v('/api/tasks'), (c) =>
    handle(c, () => {
      const m = service.model();
      const q = c.req.query();
      const kinds = csv<JobKind>(q.kind, JOB_KINDS);
      const states = csv<RunState>(q.state, STATES);
      const from = q.from ? Number(q.from) : undefined;
      const to = q.to ? Number(q.to) : undefined;
      const text = q.q?.trim().toLowerCase();
      const filtered = m.tasks.filter(
        (t) =>
          (!kinds || kinds.includes(t.kind)) &&
          (!states || states.includes(t.state)) &&
          (from === undefined || t.start >= from) &&
          (to === undefined || t.start <= to) &&
          (!q.job || t.jobKey === q.job) &&
          (!q.instance || t.instance === q.instance) &&
          (!text ||
            [t.workerId, t.node, t.statusText, t.type, t.jobKey ?? '', ...(t.guests ?? []).map((g) => String(g.vmid))]
              .join(' ')
              .toLowerCase()
              .includes(text)),
      );
      const offset = int(q.offset, 0, 0, 1_000_000);
      const limit = int(q.limit, 500, 1, 5000);
      const oldest = m.tasks.length ? m.tasks[m.tasks.length - 1]!.start : undefined;
      return {
        generatedAt: m.generatedAt,
        tasks: filtered.slice(offset, offset + limit),
        total: filtered.length,
        ...(oldest !== undefined ? { oldest } : {}),
      };
    }),
  );

  app.on('GET', v('/api/log'), (c) =>
    handle(c, () => {
      const { source, instance, upid } = c.req.query();
      if ((source !== 'pve' && source !== 'pbs') || !instance || !upid?.startsWith('UPID:') || upid.length > 400) {
        throw new LookupError('Ungültige Anfrage', 400);
      }
      return service.taskLog(source, instance, upid, int(c.req.query('tail'), 300, 10, 5000));
    }),
  );

  app.on('GET', v('/api/guests'), (c) =>
    handle(c, () => {
      const m = service.model();
      return { generatedAt: m.generatedAt, guests: m.guests };
    }),
  );

  app.on('GET', v('/api/guests/:instance/:vmid/snapshots'), (c) =>
    handle(c, () => {
      const m = service.model();
      const vmid = Number(c.req.param('vmid'));
      const guest = m.guests.find((g) => g.instance === c.req.param('instance') && g.vmid === vmid);
      if (!guest) throw new LookupError('Unbekannter Gast', 404);
      const type = guest.type === 'qemu' ? 'vm' : 'ct';
      return { generatedAt: m.generatedAt, guest, snapshots: m.snapshotsByGroup.get(`${type}/${vmid}`) ?? [] };
    }),
  );

  app.on('GET', v('/api/groups/:type/:id/snapshots'), (c) =>
    handle(c, () => {
      const m = service.model();
      const type = c.req.param('type') ?? '';
      const id = c.req.param('id') ?? '';
      return { generatedAt: m.generatedAt, snapshots: m.snapshotsByGroup.get(`${type}/${id}`) ?? [] };
    }),
  );

  app.on('GET', v('/api/orphans'), (c) =>
    handle(c, () => {
      const m = service.model();
      return { generatedAt: m.generatedAt, orphans: m.orphans };
    }),
  );

  app.on('GET', v('/api/notes'), (c) =>
    handle(c, async () => {
      const { pbs, store, ns = '', type, id, time } = c.req.query();
      if (!pbs || !store || !type || !id || !time || !/^\d+$/.test(time)) throw new LookupError('Ungültige Anfrage', 400);
      return { notes: await service.snapshotNotes(pbs, store, ns, type, id, Number(time)) };
    }),
  );

  app.all('/api/*', (c) => c.json({ error: 'Nicht gefunden' }, 404));

  // ---- Themes ----
  const sendTheme = (c: Context, id: string, file: string) => {
    const f = themes.file(id, file);
    if (!f) return c.text('Nicht gefunden', 404);
    c.header('Content-Type', f.type);
    c.header('Cache-Control', 'no-cache');
    return c.body(new Uint8Array(f.body));
  };
  app.use('/theme/*', etag());
  app.get('/theme/:id/:file', (c) => sendTheme(c, c.req.param('id'), c.req.param('file')));
  // Default theme under fixed names: index.html links these before any script runs.
  app.use('/theme.css', etag());
  app.get('/theme.css', (c) => sendTheme(c, themes.resolvedDefault(), 'theme.css'));
  for (const file of ['favicon.svg', 'favicon-32.png', 'favicon.ico', 'apple-touch-icon.png']) {
    app.get(`/${file}`, (c) => sendTheme(c, themes.resolvedDefault(), file));
  }

  // ---- Frontend ----
  app.use(
    '/assets/*',
    serveStatic({
      root: staticDir,
      onFound: (_path, c) => {
        c.header('Cache-Control', 'public, max-age=31536000, immutable');
      },
    }),
  );
  app.use('*', serveStatic({ root: staticDir }));
  let indexHtml: string | undefined;
  app.get('*', async (c) => {
    // Missing files (e.g. /favicon.ico from old clients) get a real 404, not the
    // app shell: routing is hash based, so only extension-less paths need it.
    if (/\.[a-z0-9]+$/i.test(c.req.path)) return c.text('Nicht gefunden', 404);
    indexHtml ??= await readFile(join(staticDir, 'index.html'), 'utf8').catch(() => undefined);
    if (!indexHtml) return c.text('Frontend nicht gebaut (npm run build).', 503);
    c.header('Cache-Control', 'no-cache');
    return c.html(indexHtml);
  });

  return app;
}
