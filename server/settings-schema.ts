// What the settings page offers. Every field is an environment variable of
// config.ts; the UI stores it in DATA_DIR/settings.json, and the same variable
// in the environment always wins (the field is then shown locked).
// Proxmox instances use dynamic keys (PVE_<ID>_…, PBS_<ID>_…), see below.

import type { InstanceSettings, SettingsField } from '../shared/types.ts';

export const FIELDS: SettingsField[] = [
  // ---- access ----
  {
    key: 'TRUSTED_PROXIES',
    section: 'access',
    label: 'Erlaubte Quell-IPs',
    kind: 'list',
    help: 'Nur diese IPs dürfen zugreifen (Reverse Proxy). Leer = alle.',
    placeholder: '192.0.2.10',
    doc: 'settings.md#erlaubte-quell-ips',
  },
  {
    key: 'PUBLIC_URL',
    section: 'access',
    label: 'Öffentliche Adresse',
    kind: 'text',
    help: 'Nötig für OIDC und Links in Benachrichtigungen.',
    placeholder: 'https://backup-monitor.example.com',
    doc: 'settings.md#öffentliche-adresse',
  },
  { key: 'SESSION_DAYS', section: 'access', label: 'Anmeldung gültig', kind: 'number', min: 1, max: 365, default: '7', unit: 'Tage', doc: 'settings.md#anmeldung-gültig' },
  {
    key: 'COOKIE_SECURE',
    section: 'access',
    label: 'Cookie nur über https',
    kind: 'select',
    options: [
      { value: 'auto', label: 'Automatisch' },
      { value: 'true', label: 'Immer' },
      { value: 'false', label: 'Nie' },
    ],
    default: 'auto',
    advanced: true,
    doc: 'settings.md#cookie-nur-über-https',
  },
  // ---- oidc ----
  {
    key: 'OIDC_ISSUER',
    section: 'oidc',
    label: 'Issuer-URL',
    kind: 'text',
    placeholder: 'https://sso.example.com/application/o/backup-monitor/',
    doc: 'auth.md#oidc',
  },
  { key: 'OIDC_CLIENT_ID', section: 'oidc', label: 'Client-ID', kind: 'text', doc: 'auth.md#oidc' },
  { key: 'OIDC_CLIENT_SECRET', section: 'oidc', label: 'Client-Secret', kind: 'secret', doc: 'auth.md#oidc' },
  { key: 'OIDC_LABEL', section: 'oidc', label: 'Text auf dem Anmeldeknopf', kind: 'text', default: 'SSO', doc: 'auth.md#oidc' },
  {
    key: 'OIDC_ALLOWED_GROUPS',
    section: 'oidc',
    label: 'Gruppen mit Zugriff',
    kind: 'list',
    help: 'Leer = alle Benutzer des Anbieters.',
    doc: 'auth.md#oidc',
  },
  {
    key: 'OIDC_ADMIN_GROUPS',
    section: 'oidc',
    label: 'Admin-Gruppen',
    kind: 'list',
    help: 'Leer = alle OIDC-Benutzer sind Admin.',
    doc: 'auth.md#oidc',
  },
  { key: 'OIDC_SCOPES', section: 'oidc', label: 'Scopes', kind: 'text', default: 'openid profile email', advanced: true, doc: 'auth.md#oidc' },
  { key: 'OIDC_USERNAME_CLAIM', section: 'oidc', label: 'Claim Benutzername', kind: 'text', default: 'preferred_username', advanced: true, doc: 'auth.md#oidc' },
  { key: 'OIDC_GROUPS_CLAIM', section: 'oidc', label: 'Claim Gruppen', kind: 'text', default: 'groups', advanced: true, doc: 'auth.md#oidc' },
  // ---- display ----
  {
    key: 'THEME',
    section: 'display',
    label: 'Standard-Design',
    kind: 'select',
    help: 'Gilt, bis jemand im Browser ein anderes wählt.',
    default: 'neutral',
    doc: 'themes.md',
  },
  {
    key: 'DISPLAY_TZ',
    section: 'display',
    label: 'Zeitzone der Anzeige',
    kind: 'text',
    help: 'Leer = Zeitzone des Containers.',
    placeholder: 'Europe/Berlin',
    doc: 'settings.md#zeitzonen',
  },
  {
    key: 'SCHEDULE_TZ',
    section: 'display',
    label: 'Zeitzone der Proxmox-Hosts',
    kind: 'text',
    help: 'Leer = wie die Anzeige.',
    placeholder: 'Europe/Berlin',
    doc: 'settings.md#zeitzonen',
  },
  { key: 'FOOTER_TEXT', section: 'display', label: 'Text in der Fußzeile', kind: 'text', default: 'Nur lesend.', help: 'Leer = kein Text.', doc: 'settings.md#fußzeile' },
  // ---- evaluation ----
  { key: 'STALE_HOURS', section: 'evaluation', label: 'Veraltet nach', kind: 'number', min: 1, max: 8760, default: '26', unit: 'Stunden', doc: 'settings.md#veraltet-nach' },
  {
    key: 'STALE_OVERRIDES',
    section: 'evaluation',
    label: 'Abweichungen je Gast',
    kind: 'list',
    help: 'VMID=Stunden, 0 = nie veraltet.',
    placeholder: '200=192',
    doc: 'settings.md#abweichungen-je-gast',
  },
  { key: 'HISTORY_DAYS', section: 'evaluation', label: 'Historie', kind: 'number', min: 1, max: 365, default: '45', unit: 'Tage', doc: 'settings.md#historie' },
  // ---- advanced ----
  { key: 'POLL_FAST', section: 'advanced', group: 'Abfrage alle', label: 'Laufende Tasks', kind: 'number', min: 2, max: 600, default: '10', unit: 'Sekunden', doc: 'settings.md#abfrageintervalle' },
  { key: 'POLL_TASKS', section: 'advanced', group: 'Abfrage alle', label: 'Task-Listen und Jobs', kind: 'number', min: 10, max: 3600, default: '60', unit: 'Sekunden', doc: 'settings.md#abfrageintervalle' },
  { key: 'POLL_CONFIG', section: 'advanced', group: 'Abfrage alle', label: 'Gäste und Speicher', kind: 'number', min: 30, max: 86400, default: '300', unit: 'Sekunden', doc: 'settings.md#abfrageintervalle' },
  { key: 'POLL_SNAPSHOTS', section: 'advanced', group: 'Abfrage alle', label: 'Snapshot-Listen', kind: 'number', min: 60, max: 86400, default: '600', unit: 'Sekunden', doc: 'settings.md#abfrageintervalle' },
  { key: 'REQUEST_TIMEOUT', section: 'advanced', group: 'Zeitlimit', label: 'Je Anfrage', kind: 'number', min: 1, max: 120, default: '10', unit: 'Sekunden', doc: 'settings.md#zeitlimits' },
  { key: 'SNAPSHOT_TIMEOUT', section: 'advanced', group: 'Zeitlimit', label: 'Snapshot-Listen', kind: 'number', min: 5, max: 900, default: '120', unit: 'Sekunden', doc: 'settings.md#zeitlimits' },
  { key: 'MAX_PARALLEL', section: 'advanced', group: 'Sonstiges', label: 'Parallele Anfragen je Instanz', kind: 'number', min: 1, max: 16, default: '4', doc: 'settings.md#parallele-anfragen' },
  {
    key: 'LOG_LEVEL',
    section: 'advanced',
    group: 'Sonstiges',
    label: 'Log-Level',
    kind: 'select',
    options: ['debug', 'info', 'warn', 'error'].map((v) => ({ value: v, label: v })),
    default: 'info',
    doc: 'settings.md#log-level',
  },
];

export const FIELD_KEYS = new Set(FIELDS.map((f) => f.key));
export const SECRET_FIELDS = new Set(FIELDS.filter((f) => f.kind === 'secret').map((f) => f.key));

// ---- Proxmox instances ----

export type InstanceType = 'pve' | 'pbs';
export const INSTANCE_ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;

const prefix = (t: InstanceType) => (t === 'pve' ? 'PVE' : 'PBS');
export const listKey = (t: InstanceType) => `${prefix(t)}_INSTANCES`;

export function instanceKey(t: InstanceType, id: string, field: string): string {
  return `${prefix(t)}_${id.toUpperCase().replace(/-/g, '_')}_${field}`;
}

const FIELDS_OF: Record<InstanceType, string[]> = {
  pve: ['LABEL', 'ENDPOINTS', 'FINGERPRINTS', 'TOKEN_ID', 'TOKEN_SECRET'],
  pbs: ['LABEL', 'ENDPOINT', 'FINGERPRINT', 'TOKEN_ID', 'TOKEN_SECRET'],
};

/** Keys an instance may use (for cleanup and lock checks). */
export function instanceKeys(t: InstanceType, id: string): string[] {
  return FIELDS_OF[t].map((f) => instanceKey(t, id, f));
}

/** Instance settings as seen by the UI: no secret values, lock state from the environment. */
export function readInstances(
  t: InstanceType,
  merged: Record<string, string | undefined>,
  env: Record<string, string | undefined>,
): InstanceSettings[] {
  const ids = (merged[listKey(t)] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return ids.map((id) => {
    const k = (f: string) => instanceKey(t, id, f);
    const split = (v: string | undefined) =>
      (v ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    const urls = t === 'pve' ? split(merged[k('ENDPOINTS')]) : split(merged[k('ENDPOINT')]);
    const fps = t === 'pve' ? split(merged[k('FINGERPRINTS')]) : split(merged[k('FINGERPRINT')]);
    return {
      id,
      label: merged[k('LABEL')] ?? '',
      endpoints: urls.map((url, i) => ({ url, fingerprint: fps[i] ?? '' })),
      tokenId: merged[k('TOKEN_ID')] ?? '',
      secretSet: Boolean(merged[k('TOKEN_SECRET')]),
      locked: Boolean(env[listKey(t)]) || instanceKeys(t, id).some((key) => env[key] !== undefined && env[key] !== ''),
    };
  });
}
