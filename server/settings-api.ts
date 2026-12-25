// Settings page API (admins only):
//   GET    /api/settings              everything the page shows (never secret values)
//   PUT    /api/settings              save fields, instances, local-login switch; applied without restart
//   POST   /api/settings/test         test a PVE/PBS connection (GET /version on every endpoint)
//   POST   /api/settings/fingerprint  read the certificate fingerprint of an https endpoint
//   POST   /api/themes/upload?id=…    upload a theme as ZIP (application/zip)
//   DELETE /api/themes/:id            delete an uploaded theme
// Values set in the environment are locked and rejected here.

import { connect, type PeerCertificate } from 'node:tls';
import type { Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getConnInfo } from '@hono/node-server/conninfo';
import type {
  FingerprintResult,
  InstanceInput,
  InstanceTestRequest,
  InstanceTestResult,
  SettingsFieldState,
  SettingsUpdate,
  SettingsView,
} from '../shared/types.ts';
import { ConfigError, normalizeFingerprint, setEnv } from './config.ts';
import { ApiClient } from './http/client.ts';
import { log } from './log.ts';
import { isLoopback, normalizeIp } from './net.ts';
import type { Runtime } from './runtime.ts';
import {
  FIELD_KEYS,
  FIELDS,
  INSTANCE_ID,
  instanceKey,
  instanceKeys,
  listKey,
  readInstances,
  SECRET_FIELDS,
  type InstanceType,
} from './settings-schema.ts';
import { THEME_FILES, THEME_ID, MAX_THEME_FILE } from './themes.ts';
import { readZip, ZipError } from './zip.ts';
import { v } from './api.ts';

const MAX_ZIP = 2 * 1024 * 1024;

class BadRequest extends Error {
  readonly status: 400 | 403 | 409 | 413 | 500;
  constructor(message: string, status: 400 | 403 | 409 | 413 | 500 = 400) {
    super(message);
    this.status = status;
  }
}

function socketIp(c: Context): string {
  try {
    return normalizeIp(getConnInfo(c).remote.address);
  } catch {
    return '127.0.0.1'; // tests
  }
}

export function settingsView(rt: Runtime, clientIp: string): SettingsView {
  const { auth, themes, config } = rt.built;
  const env = setEnv(rt.env);
  const merged = rt.merged();
  const themeOptions = themes.adminList().map((t) => ({ value: t.id, label: t.label }));
  const fields: SettingsFieldState[] = FIELDS.map((f) => {
    const secret = f.kind === 'secret';
    const state: SettingsFieldState = {
      ...f,
      ...(f.key === 'THEME' ? { options: themeOptions } : {}),
      value: secret ? '' : (merged[f.key] ?? ''),
      locked: env[f.key] !== undefined,
    };
    if (secret) state.secretSet = Boolean(merged[f.key]);
    return state;
  });
  return {
    writable: rt.store.writable(),
    dataDir: rt.store.dir,
    ...(rt.configError ? { configError: rt.configError } : {}),
    mode: auth.mode(),
    fields,
    instances: {
      pve: readInstances('pve', merged, env),
      pbs: readInstances('pbs', merged, env),
      pveLocked: env.PVE_INSTANCES !== undefined,
      pbsLocked: env.PBS_INSTANCES !== undefined,
    },
    users: auth.users(),
    localLoginEnabled: rt.store.get().localLoginEnabled,
    oidcConfigured: Boolean(auth.oidc),
    themes: themes.adminList(),
    clientIp,
    mock: config.mock,
  };
}

function str(v: unknown, name: string, max = 2000): string {
  if (typeof v !== 'string') throw new BadRequest(`${name}: Text erwartet`);
  if (v.length > max) throw new BadRequest(`${name}: zu lang`);
  return v.trim();
}

/**
 * A stored secret may only go where it already goes: every endpoint must be one
 * saved for this instance, with the same fingerprint. Otherwise an admin (or an
 * admin API token) could read it by pointing the instance at another server.
 */
function sameTargets(rt: Runtime, type: InstanceType, id: string, endpoints: { url: string; fingerprint?: string }[]): boolean {
  const key = (e: { url: string; fingerprint?: string }) => {
    try {
      return `${new URL(e.url).origin}|${e.fingerprint ? normalizeFingerprint(e.fingerprint) : ''}`;
    } catch {
      return undefined; // invalid URL or fingerprint
    }
  };
  const saved = new Set(readInstances(type, rt.merged(), setEnv(rt.env)).find((i) => i.id === id)?.endpoints.map(key));
  return endpoints.every((e) => {
    const k = key(e);
    return k !== undefined && saved.has(k);
  });
}

const REENTER = 'Adresse oder Fingerprint geändert, bitte das Token-Secret erneut eingeben';

/** Applies an update to copies of the stored values; returns them plus the plain overlay for validation. */
function applyUpdate(rt: Runtime, u: SettingsUpdate) {
  const env = setEnv(rt.env);
  const stored = rt.store.get();
  const values = { ...stored.values };
  const secrets = { ...stored.secrets };
  const plainSecrets: Record<string, string> = {}; // new secrets, encrypted only after validation
  const current = rt.store.overlay(); // decrypted, for keeping secrets of instances

  for (const [key, raw] of Object.entries(u.values ?? {})) {
    if (!FIELD_KEYS.has(key)) throw new BadRequest(`Unbekannte Einstellung ${key}`);
    if (env[key] !== undefined) throw new BadRequest(`${key} ist per Umgebungsvariable festgelegt`, 409);
    const v = raw === null ? '' : str(raw, key);
    if (SECRET_FIELDS.has(key)) {
      delete secrets[key];
      if (v) plainSecrets[key] = v;
    } else if (v) values[key] = v;
    else delete values[key];
  }

  // Same rule for OIDC: the client secret is sent to the issuer.
  const issuer = rt.merged().OIDC_ISSUER ?? '';
  const nextIssuer = env.OIDC_ISSUER ?? values.OIDC_ISSUER ?? '';
  if (nextIssuer && nextIssuer !== issuer) {
    if (env.OIDC_CLIENT_SECRET !== undefined) throw new BadRequest('Das Client-Secret kommt aus der Umgebung, dann auch die Issuer-URL dort setzen (OIDC_ISSUER)', 409);
    if (secrets.OIDC_CLIENT_SECRET !== undefined) throw new BadRequest('Issuer-URL geändert, bitte das Client-Secret erneut eingeben');
  }

  for (const type of ['pve', 'pbs'] as InstanceType[]) {
    const list = u.instances?.[type];
    if (!list) continue;
    if (!Array.isArray(list)) throw new BadRequest('Instanzen: Liste erwartet');
    if (env[listKey(type)] !== undefined) throw new BadRequest(`${listKey(type)} ist per Umgebungsvariable festgelegt`, 409);
    const oldIds = (values[listKey(type)] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    for (const id of oldIds) for (const k of instanceKeys(type, id)) {
      delete values[k];
      delete secrets[k];
    }
    const ids = new Set<string>();
    for (const inst of list as InstanceInput[]) {
      const id = str(inst?.id, 'ID', 32);
      if (!INSTANCE_ID.test(id)) throw new BadRequest(`Ungültige ID "${id}" (a-z, 0-9, - und _)`);
      if (ids.has(id)) throw new BadRequest(`ID "${id}" doppelt`);
      ids.add(id);
      const k = (f: string) => instanceKey(type, id, f);
      for (const key of instanceKeys(type, id)) {
        if (env[key] !== undefined) throw new BadRequest(`${key} ist per Umgebungsvariable festgelegt`, 409);
      }
      if (!Array.isArray(inst.endpoints) || inst.endpoints.length === 0) throw new BadRequest(`${id}: mindestens ein Endpunkt`);
      if (type === 'pbs' && inst.endpoints.length > 1) throw new BadRequest(`${id}: PBS hat genau einen Endpunkt`);
      const urls = inst.endpoints.map((e, i) => str(e?.url, `${id}: Endpunkt ${i + 1}`, 300));
      const fps = inst.endpoints.map((e, i) => str(e?.fingerprint ?? '', `${id}: Fingerprint ${i + 1}`, 200));
      if (fps.some(Boolean) && !fps.every(Boolean)) throw new BadRequest(`${id}: Fingerprint für alle Endpunkte oder für keinen angeben`);
      const label = str(inst.label ?? '', `${id}: Name`, 60);
      if (label) values[k('LABEL')] = label;
      values[type === 'pve' ? k('ENDPOINTS') : k('ENDPOINT')] = urls.join(',');
      if (fps.some(Boolean)) values[type === 'pve' ? k('FINGERPRINTS') : k('FINGERPRINT')] = fps.join(',');
      values[k('TOKEN_ID')] = str(inst.tokenId, `${id}: Token-ID`, 200);
      const secret = inst.secret === undefined ? current[k('TOKEN_SECRET')] : str(inst.secret, `${id}: Token-Secret`, 500);
      if (!secret) throw new BadRequest(`${id}: Token-Secret fehlt`);
      if (inst.secret === undefined && !sameTargets(rt, type, id, urls.map((url, i) => ({ url, fingerprint: fps[i]! })))) throw new BadRequest(`${id}: ${REENTER}`);
      plainSecrets[k('TOKEN_SECRET')] = secret;
    }
    if (ids.size) values[listKey(type)] = [...ids].join(',');
    else delete values[listKey(type)];
  }

  // overlay for validation: values + kept secrets (decrypted) + new secrets
  const overlay: Record<string, string> = { ...values };
  for (const k of Object.keys(secrets)) if (current[k] !== undefined) overlay[k] = current[k]!;
  Object.assign(overlay, plainSecrets);
  return { values, secrets, plainSecrets, overlay };
}

async function testInstance(rt: Runtime, r: InstanceTestRequest): Promise<InstanceTestResult> {
  const type: InstanceType = r.type === 'pbs' ? 'pbs' : 'pve';
  const tokenId = str(r.tokenId, 'Token-ID', 200);
  if (!/^[^@\s]+@[^!\s]+![^\s]+$/.test(tokenId)) throw new BadRequest('Token-ID: Format user@realm!tokenname');
  let secret = r.secret ? str(r.secret, 'Token-Secret', 500) : undefined;
  if (!Array.isArray(r.endpoints) || r.endpoints.length === 0 || r.endpoints.length > 16) throw new BadRequest('Endpunkte fehlen');
  if (!secret && r.id && INSTANCE_ID.test(r.id)) {
    secret = rt.merged()[instanceKey(type, r.id, 'TOKEN_SECRET')];
    const endpoints = r.endpoints.map((e) => ({ url: str(e?.url, 'Endpunkt', 300), fingerprint: str(e?.fingerprint ?? '', 'Fingerprint', 200) }));
    if (secret && !sameTargets(rt, type, r.id, endpoints)) throw new BadRequest(REENTER);
  }
  if (!secret) throw new BadRequest('Token-Secret fehlt');
  const authHeader = type === 'pve' ? `PVEAPIToken=${tokenId}=${secret}` : `PBSAPIToken=${tokenId}:${secret}`;
  const results = await Promise.all(
    r.endpoints.map(async (e) => {
      const url = str(e?.url, 'Endpunkt', 300);
      try {
        const u = new URL(url);
        if (u.protocol !== 'https:') throw new Error('nur https://');
        const fp = e.fingerprint ? normalizeFingerprint(e.fingerprint) : undefined;
        const client = new ApiClient({ name: 'test', endpoints: [{ url: u.origin, ...(fp ? { fingerprint: fp } : {}) }], authHeader, timeoutMs: 8000, maxParallel: 1 });
        const v = (await client.get<{ version: string; release?: string }>('/version')).data;
        return { url, ok: true, version: v.release ? `${v.version} (${v.release})` : v.version };
      } catch (err) {
        return { url, ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }),
  );
  return { ok: results.every((x) => x.ok), results };
}

function fingerprint(url: string): Promise<FingerprintResult> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return Promise.reject(new BadRequest('Keine gültige URL'));
  }
  if (u.protocol !== 'https:') return Promise.reject(new BadRequest('Nur https://'));
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const port = Number(u.port || 443);
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port, rejectUnauthorized: false, ...(/^[\d.:]+$/.test(host) ? {} : { servername: host }) });
    socket.setTimeout(8000, () => {
      socket.destroy();
      reject(new BadRequest(`Zeitüberschreitung bei ${host}:${port}`));
    });
    socket.once('error', (e) => reject(new BadRequest(`Verbindung zu ${host}:${port} fehlgeschlagen: ${e.message}`)));
    socket.once('secureConnect', () => {
      const cert: PeerCertificate = socket.getPeerCertificate();
      socket.end();
      if (!cert?.fingerprint256) return reject(new BadRequest('Kein Zertifikat erhalten'));
      const name = (x: PeerCertificate['subject'] | undefined) => (x ? (x.CN ?? Object.values(x).join(', ')) : undefined);
      resolve({
        fingerprint: cert.fingerprint256.toUpperCase(),
        ...(name(cert.subject) ? { subject: String(name(cert.subject)) } : {}),
        ...(name(cert.issuer) ? { issuer: String(name(cert.issuer)) } : {}),
        ...(cert.valid_to ? { validTo: cert.valid_to } : {}),
        selfSigned: !socket.authorized,
      });
    });
  });
}

function themeFiles(zip: Buffer): Map<string, Buffer> {
  const entries = readZip(zip, { maxEntries: 50, maxFileSize: MAX_THEME_FILE });
  const files = new Map<string, Buffer>();
  const relevant = entries.filter((e) => !e.name.startsWith('__MACOSX/') && !e.name.split('/').pop()!.startsWith('.'));
  // Files at the top level or in exactly one folder (zip of the theme folder).
  const dirs = new Set(relevant.map((e) => (e.name.includes('/') ? e.name.slice(0, e.name.indexOf('/')) : '')));
  const strip = dirs.size === 1 && !dirs.has('') ? [...dirs][0]! + '/' : '';
  for (const e of relevant) {
    const name = e.name.startsWith(strip) ? e.name.slice(strip.length) : e.name;
    if (name.includes('/') || name.includes('\\')) continue;
    if (!THEME_FILES[name]) throw new BadRequest(`Datei "${name}" ist in einem Design nicht erlaubt. Erlaubt: ${Object.keys(THEME_FILES).join(', ')}`);
    files.set(name, e.data);
  }
  if (!files.has('theme.css')) throw new BadRequest('theme.css fehlt im Archiv');
  const json = files.get('theme.json');
  if (json) {
    try {
      JSON.parse(json.toString('utf8'));
    } catch {
      throw new BadRequest('theme.json ist kein gültiges JSON');
    }
  }
  return files;
}

export function registerSettings(app: Hono, rt: Runtime, clientIp: (c: Context) => string): void {
  const guard = (c: Context) => (rt.built.auth.isAdmin(c) ? undefined : c.json({ error: 'Nur für Admins' }, 403));
  const run = async (c: Context, fn: () => unknown) => {
    const denied = guard(c);
    if (denied) return denied;
    try {
      return c.json(await fn());
    } catch (e) {
      if (e instanceof BadRequest) return c.json({ error: e.message }, e.status);
      if (e instanceof ConfigError) return c.json({ error: e.message }, 400);
      if (e instanceof ZipError) return c.json({ error: e.message }, 400);
      log.error('Einstellungen: Fehler', { path: c.req.path, error: String(e) });
      return c.json({ error: 'Interner Fehler' }, 500);
    }
  };
  const json = async (c: Context): Promise<Record<string, unknown>> => {
    try {
      const b = (await c.req.json()) as unknown;
      if (b && typeof b === 'object') return b as Record<string, unknown>;
    } catch {
      /* fall through */
    }
    throw new BadRequest('Ungültige Anfrage');
  };

  app.on('GET', v('/api/settings'), (c) => run(c, () => settingsView(rt, clientIp(c))));

  app.on('PUT', v('/api/settings'), (c) =>
    run(c, async () => {
      const u = (await json(c)) as SettingsUpdate;
      if (!rt.store.writable()) throw new BadRequest(`${rt.store.dir} ist nicht beschreibbar. Volume für DATA_DIR einhängen.`, 500);
      const { values, secrets, plainSecrets, overlay } = applyUpdate(rt, u);
      const candidate = rt.validate(overlay);

      // Do not lock out the person saving: their own address must stay allowed.
      const ip = socketIp(c);
      if (candidate.trustedProxies.length > 0 && !isLoopback(ip) && !candidate.trustedProxies.includes(ip)) {
        throw new BadRequest(`Du würdest dich aussperren: deine Verbindung kommt von ${ip}, die IP fehlt in den erlaubten Quell-IPs.`, 409);
      }
      let localLoginEnabled = rt.store.get().localLoginEnabled;
      if (typeof u.localLoginEnabled === 'boolean') {
        if (!u.localLoginEnabled && !candidate.auth.oidc) throw new BadRequest('Ohne OIDC lässt sich die lokale Anmeldung nicht abschalten.', 409);
        localLoginEnabled = u.localLoginEnabled;
      }
      for (const [k, v] of Object.entries(plainSecrets)) secrets[k] = rt.store.encrypt(v);
      rt.store.set({ values, secrets, localLoginEnabled });
      rt.reload();
      const p = rt.built.auth.principal(c);
      log.info('Einstellungen gespeichert', {
        by: p?.user ?? p?.method ?? 'unbekannt',
        keys: Object.keys(u.values ?? {}),
        instances: Object.keys(u.instances ?? {}),
      });
      return settingsView(rt, clientIp(c));
    }),
  );

  app.on('POST', v('/api/settings/test'), (c) => run(c, async () => testInstance(rt, (await json(c)) as unknown as InstanceTestRequest)));

  app.on('POST', v('/api/settings/fingerprint'), (c) =>
    run(c, async () => {
      const b = await json(c);
      return fingerprint(str(b.url, 'URL', 300));
    }),
  );

  const zipLimit = bodyLimit({ maxSize: MAX_ZIP, onError: (c) => c.json({ error: 'Archiv größer als 2 MB' }, 413) });
  app.on('POST', v('/api/themes/upload'), zipLimit, (c) =>
    run(c, async () => {
      const id = c.req.query('id') ?? '';
      if (!THEME_ID.test(id)) throw new BadRequest('Name: a-z, 0-9 und -, höchstens 40 Zeichen');
      const len = Number(c.req.header('content-length') ?? 0);
      if (len > MAX_ZIP) throw new BadRequest('Archiv größer als 2 MB', 413);
      const body = Buffer.from(await c.req.arrayBuffer());
      if (body.length > MAX_ZIP) throw new BadRequest('Archiv größer als 2 MB', 413);
      if (!rt.store.writable()) throw new BadRequest(`${rt.store.dir} ist nicht beschreibbar. Volume für DATA_DIR einhängen.`, 500);
      const files = themeFiles(body);
      try {
        rt.built.themes.install(id, files);
      } catch (e) {
        throw new BadRequest(e instanceof Error ? e.message : String(e), 409);
      }
      log.info('Design hochgeladen', { id, files: [...files.keys()] });
      return { themes: rt.built.themes.adminList() };
    }),
  );

  app.on('DELETE', v('/api/themes/:id'), (c) =>
    run(c, () => {
      const id = c.req.param('id') ?? '';
      try {
        rt.built.themes.remove(id);
      } catch (e) {
        throw new BadRequest(e instanceof Error ? e.message : String(e), 409);
      }
      log.info('Design gelöscht', { id });
      return { themes: rt.built.themes.adminList() };
    }),
  );
}
