// Notifications: channels, events and message templates. Shared by server
// (validation, sending) and settings page (forms). Documented in docs/notifications.md.

import type { JobKind } from './types.ts';

export type NotifyEvent = 'failed' | 'stale' | 'source' | 'summary';
export const NOTIFY_EVENTS: { id: NotifyEvent; label: string; hint: string }[] = [
  { id: 'failed', label: 'Job fehlgeschlagen', hint: 'Backup, GC, Prune, Verify oder Sync endet mit Fehler (oder Warnung)' },
  { id: 'stale', label: 'Backup veraltet', hint: 'Gast länger als der Schwellwert ohne neues Backup' },
  { id: 'source', label: 'Quelle nicht erreichbar', hint: 'PVE oder PBS antwortet nicht' },
  { id: 'summary', label: 'Tägliche Zusammenfassung', hint: 'Einmal am Tag zur eingestellten Uhrzeit' },
];

export type TemplateKey = 'failed' | 'failed_resolved' | 'stale' | 'stale_resolved' | 'source' | 'source_resolved' | 'summary';
export const TEMPLATE_KEYS: { id: TemplateKey; label: string }[] = [
  { id: 'failed', label: 'Job fehlgeschlagen' },
  { id: 'failed_resolved', label: 'Job wieder erfolgreich' },
  { id: 'stale', label: 'Backup veraltet' },
  { id: 'stale_resolved', label: 'Backup wieder aktuell' },
  { id: 'source', label: 'Quelle nicht erreichbar' },
  { id: 'source_resolved', label: 'Quelle wieder erreichbar' },
  { id: 'summary', label: 'Tägliche Zusammenfassung' },
];

export interface NotifyTemplate {
  title: string;
  body: string;
}

const COMMON = [
  { name: 'time', text: 'Zeitpunkt der Meldung' },
  { name: 'link', text: 'Öffentliche Adresse des Monitors (leer, wenn nicht gesetzt)' },
];
const JOB = [
  { name: 'job', text: 'Name des Jobs' },
  { name: 'kind', text: 'Art: Backup, Garbage Collection, Prune, Verify, Sync' },
  { name: 'result', text: '„fehlgeschlagen“ oder „mit Warnungen“' },
  { name: 'status', text: 'Statustext von Proxmox' },
  { name: 'guests', text: 'Betroffene Gäste (nur Backup)' },
  { name: 'instance', text: 'PVE-Cluster oder PBS' },
  { name: 'node', text: 'Node, auf dem der Task lief' },
  { name: 'start', text: 'Start des Laufs' },
  { name: 'duration', text: 'Dauer des Laufs' },
  { name: 'target', text: 'Ziel (Storage, Datastore)' },
  { name: 'upid', text: 'Task-ID (UPID)' },
];
const GUEST = [
  { name: 'guest', text: 'VMID und Name, z. B. „101 web“' },
  { name: 'vmid', text: 'VMID' },
  { name: 'name', text: 'Name des Gasts' },
  { name: 'last', text: 'Letztes Backup mit Alter, oder „keins vorhanden“' },
  { name: 'threshold', text: 'Schwellwert in Stunden' },
  { name: 'instance', text: 'PVE-Cluster' },
];
const SOURCE = [
  { name: 'source', text: 'Name der Quelle' },
  { name: 'type', text: 'PVE oder PBS' },
  { name: 'error', text: 'Fehlermeldung' },
  { name: 'since', text: 'Zuletzt erreichbar' },
];

export const PLACEHOLDERS: Record<TemplateKey, { name: string; text: string }[]> = {
  failed: [...JOB, ...COMMON],
  failed_resolved: [...JOB, { name: 'previous', text: 'Zeitpunkt des fehlgeschlagenen Laufs' }, ...COMMON],
  stale: [...GUEST, ...COMMON],
  stale_resolved: [...GUEST, ...COMMON],
  source: [...SOURCE, ...COMMON],
  source_resolved: [...SOURCE, ...COMMON],
  summary: [
    { name: 'date', text: 'Datum' },
    { name: 'status', text: '„alles in Ordnung“, „Warnungen“ oder „Probleme“' },
    { name: 'guests_ok', text: 'Gäste mit aktuellem Backup' },
    { name: 'guests_stale', text: 'Gäste mit veraltetem oder fehlendem Backup' },
    { name: 'jobs_ok', text: 'Jobs ohne Fehler' },
    { name: 'jobs_warning', text: 'Jobs mit Warnungen' },
    { name: 'jobs_error', text: 'Fehlgeschlagene Jobs' },
    { name: 'sources_ok', text: 'Erreichbare Quellen' },
    { name: 'sources_total', text: 'Alle Quellen' },
    { name: 'problems', text: 'Liste der Probleme, eine Zeile je Problem' },
    ...COMMON,
  ],
};

export const DEFAULT_TEMPLATES: Record<TemplateKey, NotifyTemplate> = {
  failed: {
    title: '{{kind}} {{result}}: {{job}}',
    body: 'Status: {{status}}\nBetroffene Gäste: {{guests}}\nWo: {{instance}} / {{node}}\nStart: {{start}} · Dauer: {{duration}}\n{{link}}',
  },
  failed_resolved: {
    title: '{{kind}} wieder erfolgreich: {{job}}',
    body: 'Lauf vom {{start}}, Dauer {{duration}}.\nZuvor fehlgeschlagen: {{previous}}',
  },
  stale: {
    title: 'Backup veraltet: {{guest}}',
    body: 'Letztes Backup: {{last}}\nSchwellwert: {{threshold}} Stunden\nCluster: {{instance}}\n{{link}}',
  },
  stale_resolved: {
    title: 'Backup wieder aktuell: {{guest}}',
    body: 'Letztes Backup: {{last}}',
  },
  source: {
    title: '{{type}} nicht erreichbar: {{source}}',
    body: 'Fehler: {{error}}\nZuletzt erreichbar: {{since}}\n{{link}}',
  },
  source_resolved: {
    title: '{{type}} wieder erreichbar: {{source}}',
    body: 'Nicht erreichbar seit: {{since}}',
  },
  summary: {
    title: 'Backup-Übersicht {{date}}: {{status}}',
    body: 'Gäste: {{guests_ok}} aktuell, {{guests_stale}} veraltet\nJobs: {{jobs_ok}} ok, {{jobs_warning}} mit Warnungen, {{jobs_error}} fehlgeschlagen\nQuellen: {{sources_ok}} von {{sources_total}} erreichbar\n{{problems}}\n{{link}}',
  },
};

export type ChannelType = 'telegram' | 'email' | 'webhook';
export type WebhookPreset = 'custom' | 'discord' | 'slack' | 'teams' | 'homeassistant';

export const CHANNEL_TYPES: { id: ChannelType; label: string }[] = [
  { id: 'telegram', label: 'Telegram' },
  { id: 'email', label: 'E-Mail' },
  { id: 'webhook', label: 'Webhook' },
];

export const WEBHOOK_PRESETS: { value: WebhookPreset; label: string }[] = [
  { value: 'custom', label: 'Eigenes JSON' },
  { value: 'discord', label: 'Discord' },
  { value: 'slack', label: 'Slack' },
  { value: 'teams', label: 'Microsoft Teams (Workflows)' },
  { value: 'homeassistant', label: 'Home Assistant' },
];

export const DEFAULT_WEBHOOK_BODY = '{\n  "event": "{{event}}",\n  "severity": "{{severity}}",\n  "title": "{{title}}",\n  "message": "{{body}}",\n  "log": "{{log}}"\n}';

export interface ChannelField {
  key: string;
  label: string;
  kind: 'text' | 'number' | 'select' | 'secret' | 'textarea';
  required?: boolean;
  placeholder?: string;
  help?: string;
  options?: { value: string; label: string }[];
  default?: string;
  /** Webhook: only for these presets. */
  presets?: WebhookPreset[];
}

export const CHANNEL_FIELDS: Record<ChannelType, ChannelField[]> = {
  telegram: [
    { key: 'botToken', label: 'Bot-Token', kind: 'secret', required: true, help: 'Von @BotFather.', placeholder: '123456:ABC…' },
    { key: 'chatId', label: 'Chat-ID', kind: 'text', required: true, help: 'Person, Gruppe oder Kanal.', placeholder: '-1001234567890' },
    { key: 'threadId', label: 'Themen-ID', kind: 'text', help: 'Nur für Gruppen mit Themen.' },
  ],
  email: [
    { key: 'host', label: 'SMTP-Server', kind: 'text', required: true, placeholder: 'smtp.example.com' },
    { key: 'port', label: 'Port', kind: 'number', default: '587' },
    {
      key: 'security',
      label: 'Verschlüsselung',
      kind: 'select',
      default: 'starttls',
      options: [
        { value: 'starttls', label: 'STARTTLS (meist Port 587)' },
        { value: 'tls', label: 'TLS (meist Port 465)' },
        { value: 'none', label: 'Keine (nur im lokalen Netz)' },
      ],
    },
    { key: 'user', label: 'Benutzername', kind: 'text', help: 'Leer = ohne Anmeldung.' },
    { key: 'password', label: 'Passwort', kind: 'secret' },
    { key: 'from', label: 'Absender', kind: 'text', required: true, placeholder: 'PBS Monitor <monitor@example.com>' },
    { key: 'to', label: 'Empfänger', kind: 'text', required: true, help: 'Mehrere mit Komma trennen.', placeholder: 'admin@example.com' },
  ],
  webhook: [
    { key: 'preset', label: 'Format', kind: 'select', default: 'custom', options: WEBHOOK_PRESETS },
    { key: 'url', label: 'URL', kind: 'secret', required: true, help: 'Wird verschlüsselt gespeichert, weil sie meist ein Geheimnis enthält.', placeholder: 'https://…' },
    {
      key: 'method',
      label: 'Methode',
      kind: 'select',
      default: 'POST',
      options: [
        { value: 'POST', label: 'POST' },
        { value: 'PUT', label: 'PUT' },
      ],
      presets: ['custom'],
    },
    { key: 'headers', label: 'Zusätzliche Header', kind: 'secret', help: 'Eine Zeile je Header: Name: Wert', placeholder: 'Authorization: Bearer …', presets: ['custom'] },
    { key: 'body', label: 'JSON-Vorlage', kind: 'textarea', default: DEFAULT_WEBHOOK_BODY, help: 'Platzhalter wie in den Texten, zusätzlich {{title}}, {{body}}, {{log}}, {{event}}, {{severity}}.', presets: ['custom'] },
  ],
};

export interface ChannelStatus {
  lastOk?: number;
  lastError?: string;
  lastErrorAt?: number;
}

export interface NotifyChannelView {
  id: string;
  name: string;
  type: ChannelType;
  enabled: boolean;
  events: NotifyEvent[];
  /** Attach the end of the task log to "Job fehlgeschlagen". */
  includeLog: boolean;
  logLines: number;
  /** Non-secret fields. */
  config: Record<string, string>;
  /** Secret fields that have a value. */
  secretsSet: string[];
  status?: ChannelStatus;
}

export interface NotifyChannelInput {
  /** Missing for a new channel. */
  id?: string;
  name: string;
  type: ChannelType;
  enabled: boolean;
  events: NotifyEvent[];
  includeLog: boolean;
  logLines: number;
  config: Record<string, string>;
  /** New secret values; missing = keep, '' = remove. */
  secrets: Record<string, string>;
}

export interface NotifyRules {
  /** "HH:MM" in the display time zone. */
  summaryTime: string;
  /** "Job fehlgeschlagen" also for runs with warnings. */
  warnings: boolean;
  /** Job kinds for "Job fehlgeschlagen". */
  kinds: JobKind[];
  /** Send "wieder erfolgreich/aktuell/erreichbar" when a problem is gone. */
  resolved: boolean;
}

export interface NotifySettingsView extends NotifyRules {
  writable: boolean;
  channels: NotifyChannelView[];
  /** Effective templates (custom or default). */
  templates: Record<TemplateKey, NotifyTemplate>;
  /** Keys with an own text. */
  customTemplates: TemplateKey[];
}

export interface NotifySettingsUpdate extends Partial<NotifyRules> {
  channels?: NotifyChannelInput[];
  /** Equal to the default (or null) = back to the default. */
  templates?: Partial<Record<TemplateKey, NotifyTemplate | null>>;
}

export interface NotifyTestResult {
  ok: boolean;
  error?: string;
}
