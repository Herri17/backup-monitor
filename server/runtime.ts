// Builds the running app from the effective configuration (UI values with the
// environment on top) and rebuilds it when settings change: the HTTP server
// keeps running, only the handler, collector and auth are swapped. Instances
// whose connection did not change keep their collected data.

import { join } from 'node:path';
import type { Hono } from 'hono';
import { createApp } from './api.ts';
import { Auth, type FailMap } from './auth/auth.ts';
import { createPbsApi } from './clients/pbs.ts';
import { createPveApi } from './clients/pve.ts';
import { Collector, type PbsSource, type PveSource } from './collect/collector.ts';
import { emptyPbs, emptyPve } from './collect/raw.ts';
import { ConfigError, loadConfig, mergeEnv, setEnv, type Config, type OidcConfig } from './config.ts';
import type { Oidc } from './auth/oidc.ts';
import { ApiClient } from './http/client.ts';
import { log, setLogLevel } from './log.ts';
import { createMockSources } from './mock/mock.ts';
import { Service } from './service.ts';
import { registerSettings } from './settings-api.ts';
import { registerPublic } from './public-api.ts';
import { registerNotify } from './notify/api.ts';
import { Notifier } from './notify/engine.ts';
import type { SettingsStore } from './settings.ts';
import { Themes } from './themes.ts';

export interface RuntimeOptions {
  env: NodeJS.ProcessEnv;
  store: SettingsStore;
  staticDir: string;
  sessionKey: Buffer;
  /** Start the collector (off in tests). */
  collect?: boolean;
  /** Tests: build the OIDC client (e.g. against an http test provider). */
  oidcFactory?: (cfg: OidcConfig) => Oidc;
}

interface Built {
  config: Config;
  collector: Collector;
  service: Service;
  themes: Themes;
  auth: Auth;
  app: Hono;
}

const connKey = (c: Config, kind: string, p: unknown) => JSON.stringify([kind, p, c.requestTimeoutMs, c.snapshotTimeoutMs, c.maxParallel]);

export class Runtime {
  readonly env: NodeJS.ProcessEnv;
  readonly store: SettingsStore;
  readonly staticDir: string;
  private readonly key: Buffer;
  private readonly collect: boolean;
  private readonly oidcFactory: ((cfg: OidcConfig) => Oidc) | undefined;
  private readonly fails: FailMap = new Map();
  private mock: { pve: PveSource[]; pbs: PbsSource[] } | undefined;
  private current: Built | undefined;
  private conn = new Map<string, string>();
  /** Saved values were invalid at start: running with the environment only. */
  configError: string | undefined;
  /** Access rules from the UI were lost with it: without a local user the monitor stays closed. */
  private accessLost = false;
  /** Survives reloads; reads the current service and config on every round. */
  readonly notifier: Notifier;

  constructor(opts: RuntimeOptions) {
    this.env = opts.env;
    this.store = opts.store;
    this.staticDir = opts.staticDir;
    this.key = opts.sessionKey;
    this.collect = opts.collect ?? true;
    this.oidcFactory = opts.oidcFactory;
    this.notifier = new Notifier({ store: this.store, dataDir: this.store.dir, service: () => this.built.service, config: () => this.built.config });
  }

  get built(): Built {
    if (!this.current) throw new Error('Runtime nicht gestartet');
    return this.current;
  }

  get app(): Hono {
    return this.built.app;
  }

  get config(): Config {
    return this.built.config;
  }

  /** Effective variables: saved UI values with the environment on top. */
  merged(overlay: Record<string, string> = this.store.overlay()): NodeJS.ProcessEnv {
    return mergeEnv(this.env, overlay);
  }

  /** Throws ConfigError if the combination is invalid. */
  validate(overlay: Record<string, string>): Config {
    return loadConfig(this.merged(overlay));
  }

  /** Saved access rules that the environment does not replace. */
  private hasStoredAccess(): boolean {
    const s = this.store.get();
    const env = setEnv(this.env);
    return [...Object.keys(s.values), ...Object.keys(s.secrets)].some((k) => (k.startsWith('OIDC_') || k === 'TRUSTED_PROXIES') && env[k] === undefined);
  }

  /**
   * First build. Invalid saved values: fall back to the environment and report
   * it in the UI. If access rules are lost that way, the monitor must not
   * become more open than before: OIDC is off (its group rules may be missing)
   * and only local users can log in, see Auth.mode().
   */
  start(): void {
    let config: Config;
    try {
      config = loadConfig(this.merged());
    } catch (e) {
      if (!(e instanceof ConfigError)) throw e;
      config = loadConfig(this.merged({})); // environment only; throws if that is invalid too
      this.configError = e.message;
      log.error(`Gespeicherte Einstellungen ungültig, starte nur mit den Umgebungsvariablen: ${e.message}`);
      this.accessLost = this.hasStoredAccess();
    }
    if (this.store.broken()) {
      this.configError = `${this.store.file} ist nicht lesbar`;
      this.accessLost = true;
    }
    if (this.accessLost) delete config.auth.oidc;
    this.swap(config);
    if (this.collect) this.notifier.start();
  }

  /** Rebuild from the saved settings, e.g. after a change in the UI. */
  reload(): void {
    const config = loadConfig(this.merged());
    this.configError = undefined;
    this.accessLost = false;
    this.swap(config);
    log.info('Einstellungen übernommen', { pve: config.pve.map((p) => p.id), pbs: config.pbs.map((p) => p.id) });
  }

  stop(): void {
    this.notifier.stop();
    this.current?.collector.stop();
  }

  private sources(config: Config): { pve: PveSource[]; pbs: PbsSource[] } {
    if (config.mock) return (this.mock ??= createMockSources());
    const old = this.current;
    const conn = new Map<string, string>();
    const reuse = <T extends PveSource | PbsSource>(list: T[] | undefined, kind: string, id: string, key: string): T | undefined => {
      const prev = list?.find((s) => s.raw.id === id);
      return prev && this.conn.get(`${kind}:${id}`) === key ? prev : undefined;
    };
    const pve = config.pve.map((p) => {
      const key = connKey(config, 'pve', p);
      conn.set(`pve:${p.id}`, key);
      const prev = reuse(old?.collector.pve, 'pve', p.id, key);
      if (prev) {
        prev.raw.label = p.label;
        return prev;
      }
      return {
        raw: emptyPve(p.id, p.label),
        api: createPveApi(
          new ApiClient({ name: p.id, endpoints: p.endpoints, authHeader: p.authHeader, timeoutMs: config.requestTimeoutMs, maxParallel: config.maxParallel }),
        ),
      };
    });
    const pbs = config.pbs.map((p) => {
      const key = connKey(config, 'pbs', p);
      conn.set(`pbs:${p.id}`, key);
      const prev = reuse(old?.collector.pbs, 'pbs', p.id, key);
      if (prev) {
        prev.raw.label = p.label;
        return prev;
      }
      return {
        raw: emptyPbs(p.id, p.label, new URL(p.endpoint.url).hostname, p.endpoint.fingerprint),
        api: createPbsApi(
          new ApiClient({ name: p.id, endpoints: [p.endpoint], authHeader: p.authHeader, timeoutMs: config.requestTimeoutMs, maxParallel: config.maxParallel }),
          config.snapshotTimeoutMs,
        ),
      };
    });
    this.conn = conn;
    return { pve, pbs };
  }

  private swap(config: Config): void {
    setLogLevel(config.logLevel);
    const sources = this.sources(config);
    const collector = new Collector(config, sources.pve, sources.pbs);
    const service = new Service(config, collector);
    const themes = new Themes(join(this.staticDir, 'themes'), config.themesDir, config.theme, Date.now, join(config.dataDir, 'themes'));
    const oidc = config.auth.oidc && this.oidcFactory ? this.oidcFactory(config.auth.oidc) : undefined;
    const auth = new Auth(config, this.store, this.key, { fails: this.fails, accessLost: () => this.accessLost, ...(oidc ? { oidc } : {}) });
    const app = createApp(config, service, this.staticDir, themes, auth, (a, clientIp) => {
      registerSettings(a, this, clientIp);
      registerPublic(a, this);
      registerNotify(a, this);
    });
    const previous = this.current;
    this.current = { config, collector, service, themes, auth, app };
    previous?.collector.stop();
    if (this.collect) void collector.start().catch((e: unknown) => log.error('Collector-Start fehlgeschlagen', { error: String(e) }));
  }
}
