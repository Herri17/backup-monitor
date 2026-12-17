import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { createApp } from './api.ts';
import { createPbsApi } from './clients/pbs.ts';
import { createPveApi } from './clients/pve.ts';
import { Collector, type PbsSource, type PveSource } from './collect/collector.ts';
import { emptyPbs, emptyPve } from './collect/raw.ts';
import { ConfigError, loadConfig, type Config } from './config.ts';
import { ApiClient } from './http/client.ts';
import { log, setLogLevel } from './log.ts';
import { createMockSources } from './mock/mock.ts';
import { Service } from './service.ts';
import { Themes } from './themes.ts';
import { Auth } from './auth/auth.ts';
import { SettingsStore, sessionKey } from './settings.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function realSources(config: Config): { pve: PveSource[]; pbs: PbsSource[] } {
  const pve = config.pve.map((p) => ({
    raw: emptyPve(p.id, p.label),
    api: createPveApi(
      new ApiClient({ name: p.id, endpoints: p.endpoints, authHeader: p.authHeader, timeoutMs: config.requestTimeoutMs, maxParallel: config.maxParallel }),
    ),
  }));
  const pbs = config.pbs.map((p) => ({
    raw: emptyPbs(p.id, p.label, new URL(p.endpoint.url).hostname, p.endpoint.fingerprint),
    api: createPbsApi(
      new ApiClient({ name: p.id, endpoints: [p.endpoint], authHeader: p.authHeader, timeoutMs: config.requestTimeoutMs, maxParallel: config.maxParallel }),
      config.snapshotTimeoutMs,
    ),
  }));
  return { pve, pbs };
}

async function main(): Promise<void> {
  let config: Config;
  try {
    config = loadConfig();
  } catch (e) {
    console.error(`Konfiguration ungültig: ${e instanceof ConfigError ? e.message : String(e)}`);
    process.exit(1);
  }
  setLogLevel(config.logLevel);

  const sources = config.mock ? createMockSources() : realSources(config);
  const collector = new Collector(config, sources.pve, sources.pbs);
  const service = new Service(config, collector);
  const staticDir = process.env.STATIC_DIR ?? join(root, 'dist', 'web');
  const themes = new Themes(join(staticDir, 'themes'), config.themesDir, config.theme);
  const settings = new SettingsStore(config.dataDir);
  const ownLogin = Boolean(config.auth.local || config.auth.oidc);
  // Without own login no key file is written (the container may stay read-only).
  const key = ownLogin ? sessionKey(config.dataDir, config.auth.sessionSecret) : randomBytes(32);
  const auth = new Auth(config, settings, key);
  const app = createApp(config, service, staticDir, themes, auth);

  const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
    log.info(`PBS Monitor lauscht auf ${config.host}:${info.port}${config.mock ? ' (Mock-Daten)' : ''}`, {
      pve: config.mock ? ['mock'] : config.pve.map((p) => p.id),
      pbs: config.mock ? ['mock'] : config.pbs.map((p) => p.id),
      login: [config.auth.local ? 'lokal' : '', config.auth.oidc ? 'oidc' : ''].filter(Boolean).join('+') || 'keine (Reverse Proxy)',
    });
  });

  // Serve immediately; the first collection round fills the cache in the background.
  void collector.start().catch((e: unknown) => log.error('Collector-Start fehlgeschlagen', { error: String(e) }));

  const shutdown = () => {
    log.info('Beende …');
    collector.stop();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

void main();
