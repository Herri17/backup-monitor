import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { ConfigError } from './config.ts';
import { log } from './log.ts';
import { Runtime } from './runtime.ts';
import { SettingsStore, sessionKey } from './settings.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function main(): void {
  const dataDir = process.env.DATA_DIR?.trim() || '/data';
  const settingsKey = process.env.SETTINGS_KEY?.trim();
  if (settingsKey && settingsKey.length < 32) {
    console.error('Konfiguration ungültig: SETTINGS_KEY braucht mindestens 32 Zeichen');
    process.exit(1);
  }
  const store = new SettingsStore(dataDir, settingsKey ? { keySecret: settingsKey } : {});
  const sessionSecret = process.env.SESSION_SECRET?.trim();
  if (sessionSecret && sessionSecret.length < 32) {
    console.error('Konfiguration ungültig: SESSION_SECRET: mindestens 32 Zeichen');
    process.exit(1);
  }
  const runtime = new Runtime({
    env: process.env,
    store,
    staticDir: process.env.STATIC_DIR ?? join(root, 'dist', 'web'),
    // Stable across reloads; without a writable DATA_DIR it only lives in memory.
    sessionKey: sessionKey(dataDir, sessionSecret),
  });
  try {
    runtime.start();
  } catch (e) {
    console.error(`Konfiguration ungültig: ${e instanceof ConfigError ? e.message : String(e)}`);
    process.exit(1);
  }

  const config = runtime.config;
  // The handler is looked up per request, so a reload swaps it in place.
  const server = serve({ fetch: (req, env) => runtime.app.fetch(req, env), port: config.port, hostname: config.host }, (info) => {
    const { auth } = runtime.built;
    log.info(`PBS Monitor lauscht auf ${config.host}:${info.port}${config.mock ? ' (Mock-Daten)' : ''}`, {
      pve: config.mock ? ['mock'] : config.pve.map((p) => p.id),
      pbs: config.mock ? ['mock'] : config.pbs.map((p) => p.id),
      login:
        {
          login: [auth.localAllowed() ? 'lokal' : '', auth.oidc ? 'oidc' : ''].filter(Boolean).join('+'),
          proxy: 'keine (Reverse Proxy)',
          setup: 'Ersteinrichtung ausstehend',
          open: 'keine (Demo)',
          locked: 'gesperrt',
        }[auth.mode()] || 'keine',
      settings: store.writable() ? store.file : `${dataDir} nicht beschreibbar (Einstellungen nur per Umgebung)`,
    });
    if (auth.mode() === 'locked') {
      log.error('Zugriff gesperrt: Die gespeicherten Einstellungen sind unbrauchbar. Wiederherstellen oder Admin per CLI anlegen, siehe docs/troubleshooting.md');
    }
    if (auth.mode() === 'setup') {
      log.warn(`Ersteinrichtung: Monitor im Browser öffnen und den ersten Admin anlegen (nur aus dem lokalen Netz möglich).`);
    }
  });

  const shutdown = () => {
    log.info('Beende …');
    runtime.stop();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main();
