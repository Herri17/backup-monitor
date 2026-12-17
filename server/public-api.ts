// API for dashboards and scripts (documented in docs/api.md):
//   GET    /api/v1/summary        traffic light, counts and problems
//   GET    /api/v1/sources        state of every PVE/PBS
//   GET    /api/v1/datastores     PBS datastores with usage
//   GET    /api/v1/metrics        Prometheus format (also /metrics)
//   GET    /api/v1/openapi.json   machine-readable description
//   POST   /api/v1/refresh        fetch everything from PVE/PBS now (admin)
//   GET    /api/v1/tokens         API tokens (admins in the browser)
//   POST   /api/v1/tokens         create a token; the value is shown once
//   DELETE /api/v1/tokens/:id     revoke a token
// The other data endpoints (status, jobs, tasks, guests …) live in api.ts.

import type { Context, Hono } from 'hono';
import type { ApiTokenCreated, ApiTokensResponse } from '../shared/types.ts';
import { TokenError } from './auth/tokens.ts';
import { v } from './api.ts';
import { log } from './log.ts';
import { metrics, summary } from './metrics.ts';
import { openapi } from './openapi.ts';
import type { Runtime } from './runtime.ts';

export function registerPublic(app: Hono, rt: Runtime): void {
  const fail = (c: Context, e: unknown) => {
    if (e instanceof TokenError) return c.json({ error: e.message }, e.status);
    log.error('API-Fehler', { path: c.req.path, error: e instanceof Error ? e.message : String(e) });
    return c.json({ error: 'Interner Fehler' }, 500);
  };
  /** Admin in the browser (session or proxy); API tokens cannot manage tokens. */
  const browserAdmin = (c: Context) => {
    const p = rt.built.auth.principal(c);
    if (!p?.admin) return c.json({ error: 'Nur für Admins' }, 403);
    if (p.method === 'token') return c.json({ error: 'Tokens lassen sich nur im Browser verwalten.' }, 403);
    return undefined;
  };

  app.on('GET', v('/api/summary'), (c) => c.json(summary(rt.built.service)));

  app.on('GET', v('/api/sources'), (c) => {
    const s = rt.built.service.status(undefined);
    return c.json({ generatedAt: s.generatedAt, sources: s.sources });
  });

  app.on('GET', v('/api/datastores'), (c) => {
    const m = rt.built.service.model();
    return c.json({ generatedAt: m.generatedAt, datastores: m.datastores });
  });

  const sendMetrics = (c: Context) => {
    c.header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    c.header('Cache-Control', 'no-store');
    return c.body(metrics(rt.built.service));
  };
  app.on('GET', v('/api/metrics'), sendMetrics);
  // Usual path for Prometheus; outside /api, so the check happens here.
  app.get('/metrics', (c) => {
    const { auth } = rt.built;
    if (auth.token(c) === false) return c.text('Ungültiger oder abgelaufener API-Token\n', 401);
    if (!auth.principal(c)) {
      c.header('WWW-Authenticate', 'Bearer');
      return c.text('API-Token erforderlich (Authorization: Bearer …)\n', 401);
    }
    return sendMetrics(c);
  });

  app.on('GET', v('/api/openapi.json'), (c) => c.json(openapi()));

  app.on('POST', v('/api/refresh'), (c) => {
    if (!rt.built.auth.isAdmin(c)) return c.json({ error: 'Nur für Admins' }, 403);
    const collector = rt.built.collector;
    void (async () => {
      for (const tier of ['config', 'tasks', 'snapshots', 'fast'] as const) await collector.run(tier);
    })().catch((e: unknown) => log.error('Aktualisierung fehlgeschlagen', { error: String(e) }));
    const p = rt.built.auth.principal(c);
    log.info('Aktualisierung angestoßen', { by: p?.user ?? p?.method });
    return c.json({ started: true }, 202);
  });

  app.on('GET', v('/api/tokens'), (c) => browserAdmin(c) ?? c.json({ tokens: rt.built.auth.tokens.list() } satisfies ApiTokensResponse));

  app.on('POST', v('/api/tokens'), async (c) => {
    const denied = browserAdmin(c);
    if (denied) return denied;
    try {
      const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      const { token, info } = rt.built.auth.tokens.create(b.name, b.role, b.expiresDays);
      const p = rt.built.auth.principal(c);
      log.info('API-Token angelegt', { name: info.name, role: info.role, by: p?.user ?? p?.method });
      return c.json({ token, info, tokens: rt.built.auth.tokens.list() } satisfies ApiTokenCreated);
    } catch (e) {
      return fail(c, e);
    }
  });

  app.on('DELETE', v('/api/tokens/:id'), (c) => {
    const denied = browserAdmin(c);
    if (denied) return denied;
    try {
      const id = c.req.param('id') ?? '';
      rt.built.auth.tokens.revoke(id);
      const p = rt.built.auth.principal(c);
      log.info('API-Token widerrufen', { id, by: p?.user ?? p?.method });
      return c.json({ tokens: rt.built.auth.tokens.list() } satisfies ApiTokensResponse);
    } catch (e) {
      return fail(c, e);
    }
  });
}
