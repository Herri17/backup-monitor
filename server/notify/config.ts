// Stored notification settings (settings.json → notifications) and their
// conversion to and from what the settings page sees. Secret channel fields
// (bot token, SMTP password, webhook URL and headers) are stored encrypted.

import { randomBytes } from 'node:crypto';
import { JOB_KINDS, type JobKind } from '../../shared/types.ts';
import {
  CHANNEL_FIELDS,
  DEFAULT_TEMPLATES,
  NOTIFY_EVENTS,
  TEMPLATE_KEYS,
  type ChannelType,
  type NotifyChannelInput,
  type NotifyChannelView,
  type NotifyEvent,
  type NotifyRules,
  type NotifySettingsUpdate,
  type NotifyTemplate,
  type TemplateKey,
  type WebhookPreset,
} from '../../shared/notify.ts';
import type { SettingsStore } from '../settings.ts';

export interface StoredChannel {
  id: string;
  name: string;
  type: ChannelType;
  enabled: boolean;
  events: NotifyEvent[];
  includeLog: boolean;
  logLines: number;
  config: Record<string, string>;
  /** Encrypted values. */
  secrets: Record<string, string>;
}

export interface StoredNotify extends NotifyRules {
  channels: StoredChannel[];
  templates: Partial<Record<TemplateKey, NotifyTemplate>>;
}

/** A channel with decrypted secrets, ready to send. */
export interface Channel extends Omit<StoredChannel, 'secrets'> {
  secrets: Record<string, string>;
}

export class NotifyConfigError extends Error {}

const TYPES: ChannelType[] = ['telegram', 'email', 'webhook'];
const EVENTS = NOTIFY_EVENTS.map((e) => e.id);
const TEMPLATE_IDS = TEMPLATE_KEYS.map((t) => t.id);
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_TEMPLATE = 4000;

export const DEFAULT_RULES: NotifyRules = { summaryTime: '07:00', warnings: true, kinds: [...JOB_KINDS], resolved: true };

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const strMap = (v: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [k, s] of Object.entries(obj(v))) if (typeof s === 'string' && /^[a-zA-Z]{1,32}$/.test(k)) out[k] = s;
  return out;
};
const clampLines = (v: unknown) => (Number.isInteger(v) ? Math.min(200, Math.max(5, v as number)) : 30);

/** Lenient read of settings.json: drops what does not fit instead of failing. */
export function readStored(raw: unknown): StoredNotify {
  const r = obj(raw);
  const channels: StoredChannel[] = [];
  for (const c of Array.isArray(r.channels) ? r.channels : []) {
    const x = obj(c);
    if (typeof x.id !== 'string' || !/^[0-9a-f]{8}$/.test(x.id) || !TYPES.includes(x.type as ChannelType)) continue;
    if (channels.some((o) => o.id === x.id)) continue;
    channels.push({
      id: x.id,
      name: typeof x.name === 'string' ? x.name.slice(0, 60) : x.id,
      type: x.type as ChannelType,
      enabled: x.enabled !== false,
      events: (Array.isArray(x.events) ? x.events : []).filter((e): e is NotifyEvent => EVENTS.includes(e as NotifyEvent)),
      includeLog: x.includeLog === true,
      logLines: clampLines(x.logLines),
      config: strMap(x.config),
      secrets: strMap(x.secrets),
    });
  }
  const templates: Partial<Record<TemplateKey, NotifyTemplate>> = {};
  for (const [k, t] of Object.entries(obj(r.templates))) {
    const tt = obj(t);
    if (TEMPLATE_IDS.includes(k as TemplateKey) && typeof tt.title === 'string' && typeof tt.body === 'string') {
      templates[k as TemplateKey] = { title: tt.title, body: tt.body };
    }
  }
  const kinds = Array.isArray(r.kinds) ? r.kinds.filter((k): k is JobKind => JOB_KINDS.includes(k as JobKind)) : DEFAULT_RULES.kinds;
  return {
    channels,
    templates,
    summaryTime: typeof r.summaryTime === 'string' && TIME.test(r.summaryTime) ? r.summaryTime : DEFAULT_RULES.summaryTime,
    warnings: typeof r.warnings === 'boolean' ? r.warnings : DEFAULT_RULES.warnings,
    kinds,
    resolved: typeof r.resolved === 'boolean' ? r.resolved : DEFAULT_RULES.resolved,
  };
}

export const loadNotify = (store: SettingsStore): StoredNotify => readStored(store.get().notifications);

export function template(n: StoredNotify, key: TemplateKey): NotifyTemplate {
  return n.templates[key] ?? DEFAULT_TEMPLATES[key];
}

const isSecret = (type: ChannelType, key: string) => CHANNEL_FIELDS[type].some((f) => f.key === key && f.kind === 'secret');

export function channelView(c: StoredChannel): NotifyChannelView {
  return {
    id: c.id,
    name: c.name,
    type: c.type,
    enabled: c.enabled,
    events: c.events,
    includeLog: c.includeLog,
    logLines: c.logLines,
    config: c.config,
    secretsSet: Object.keys(c.secrets).filter((k) => isSecret(c.type, k)),
  };
}

export function decryptChannel(store: SettingsStore, c: StoredChannel): Channel {
  const secrets: Record<string, string> = {};
  for (const [k, blob] of Object.entries(c.secrets)) {
    const plain = store.decrypt(blob);
    if (plain !== undefined) secrets[k] = plain;
  }
  return { ...c, secrets };
}

function text(v: unknown, name: string, max: number): string {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw new NotifyConfigError(`${name}: Text erwartet`);
  if (v.length > max) throw new NotifyConfigError(`${name}: zu lang`);
  return v.trim();
}

/** Where an e-mail channel sends its password (defaults as in deliver.ts). */
function smtpTarget(c: Record<string, string>): string {
  const security = c.security ?? 'starttls';
  return [c.host, c.port || (security === 'tls' ? '465' : '587'), security].join('|');
}

/** Checks one channel; returns it with plain secrets (existing ones from `old`). */
export function checkChannel(store: SettingsStore, input: NotifyChannelInput, old: StoredChannel | undefined): Channel {
  const name = text(input.name, 'Name', 60);
  if (!name) throw new NotifyConfigError('Name des Kanals fehlt');
  if (!TYPES.includes(input.type)) throw new NotifyConfigError(`${name}: unbekannte Art`);
  if (old && old.type !== input.type) old = undefined; // type changed: nothing to keep
  const events = (Array.isArray(input.events) ? input.events : []).filter((e) => EVENTS.includes(e));
  const preset = (input.type === 'webhook' ? text(input.config?.preset, 'Format', 20) || 'custom' : 'custom') as WebhookPreset;
  const config: Record<string, string> = {};
  const secrets: Record<string, string> = old ? decryptChannel(store, old).secrets : {};
  for (const f of CHANNEL_FIELDS[input.type]) {
    if (f.presets && !f.presets.includes(preset)) {
      delete secrets[f.key];
      continue;
    }
    if (f.kind === 'secret') {
      const v = input.secrets?.[f.key];
      if (v !== undefined) {
        const t = text(v, `${name}: ${f.label}`, 4000);
        if (t) secrets[f.key] = t;
        else delete secrets[f.key];
      }
      if (f.required && !secrets[f.key]) throw new NotifyConfigError(`${name}: ${f.label} fehlt`);
      continue;
    }
    const v = text(input.config?.[f.key], `${name}: ${f.label}`, f.kind === 'textarea' ? 8000 : 500);
    if (f.required && !v) throw new NotifyConfigError(`${name}: ${f.label} fehlt`);
    if (f.options && v && !f.options.some((o) => o.value === v)) throw new NotifyConfigError(`${name}: ${f.label} ungültig`);
    if (f.kind === 'number' && v && !/^\d{1,5}$/.test(v)) throw new NotifyConfigError(`${name}: ${f.label} muss eine Zahl sein`);
    if (v) config[f.key] = v;
  }
  // Stored secrets only go where they already went; a new target needs them again.
  const kept = (key: string) => Boolean(secrets[key]) && input.secrets?.[key] === undefined;
  if (old && input.type === 'email' && kept('password') && smtpTarget(config) !== smtpTarget(old.config)) {
    throw new NotifyConfigError(`${name}: SMTP-Server, Port oder Verschlüsselung geändert, bitte das Passwort erneut eingeben`);
  }
  if (input.type === 'webhook') {
    let url: URL;
    try {
      url = new URL(secrets.url ?? '');
    } catch {
      throw new NotifyConfigError(`${name}: URL ungültig`);
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new NotifyConfigError(`${name}: URL muss mit http:// oder https:// beginnen`);
    if (old && kept('headers')) {
      const before = decryptChannel(store, old).secrets.url;
      if (!before || !URL.canParse(before) || new URL(before).origin !== url.origin) {
        throw new NotifyConfigError(`${name}: Ziel der URL geändert, bitte die zusätzlichen Header erneut eingeben oder entfernen`);
      }
    }
    for (const line of (secrets.headers ?? '').split('\n').map((l) => l.trim()).filter(Boolean)) {
      if (!/^[A-Za-z0-9-]{1,64}:\s*\S/.test(line)) throw new NotifyConfigError(`${name}: Header-Zeile „${line.split(':')[0]}“ ungültig (Name: Wert)`);
    }
  }
  if (input.type === 'email') {
    const to = (config.to ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!to.length || to.some((a) => !/^[^@\s]+@[^@\s]+$/.test(a))) throw new NotifyConfigError(`${name}: Empfänger ungültig`);
  }
  if (input.type === 'telegram' && !/^-?\d{1,20}$|^@[A-Za-z0-9_]{5,32}$/.test(config.chatId ?? '')) {
    throw new NotifyConfigError(`${name}: Chat-ID ungültig (Zahl oder @kanalname)`);
  }
  return {
    id: old?.id ?? input.id ?? randomBytes(4).toString('hex'),
    name,
    type: input.type,
    enabled: input.enabled !== false,
    events,
    includeLog: input.includeLog === true,
    logLines: clampLines(input.logLines),
    config,
    secrets,
  };
}

/** Applies an update from the settings page and returns what to store. */
export function applyUpdate(store: SettingsStore, current: StoredNotify, u: NotifySettingsUpdate): StoredNotify {
  const next: StoredNotify = { ...current, channels: current.channels, templates: { ...current.templates } };
  if (u.summaryTime !== undefined) {
    if (typeof u.summaryTime !== 'string' || !TIME.test(u.summaryTime)) throw new NotifyConfigError('Uhrzeit der Zusammenfassung: HH:MM');
    next.summaryTime = u.summaryTime;
  }
  if (u.warnings !== undefined) next.warnings = u.warnings === true;
  if (u.resolved !== undefined) next.resolved = u.resolved === true;
  if (u.kinds !== undefined) {
    if (!Array.isArray(u.kinds)) throw new NotifyConfigError('Arten: Liste erwartet');
    next.kinds = JOB_KINDS.filter((k) => u.kinds!.includes(k));
  }
  for (const [k, t] of Object.entries(u.templates ?? {})) {
    if (!TEMPLATE_IDS.includes(k as TemplateKey)) throw new NotifyConfigError(`Unbekannte Vorlage ${k}`);
    const key = k as TemplateKey;
    if (t === null) {
      delete next.templates[key];
      continue;
    }
    const title = text(t.title, 'Titel', 300);
    const body = typeof t.body === 'string' && t.body.length <= MAX_TEMPLATE ? t.body.replace(/\r\n/g, '\n').trimEnd() : undefined;
    if (!title || body === undefined) throw new NotifyConfigError('Vorlage: Titel fehlt oder Text zu lang');
    const def = DEFAULT_TEMPLATES[key];
    if (title === def.title && body === def.body) delete next.templates[key];
    else next.templates[key] = { title, body };
  }
  if (u.channels !== undefined) {
    if (!Array.isArray(u.channels) || u.channels.length > 50) throw new NotifyConfigError('Kanäle: höchstens 50');
    const names = new Set<string>();
    next.channels = u.channels.map((input) => {
      const old = input.id ? current.channels.find((c) => c.id === input.id) : undefined;
      const ch = checkChannel(store, input, old);
      if (names.has(ch.name)) throw new NotifyConfigError(`Name „${ch.name}“ doppelt`);
      names.add(ch.name);
      const secrets: Record<string, string> = {};
      for (const [k, v] of Object.entries(ch.secrets)) secrets[k] = store.encrypt(v);
      return { ...ch, secrets };
    });
  }
  return next;
}
