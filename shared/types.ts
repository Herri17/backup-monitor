// Data model shared by backend and frontend. All timestamps are Unix seconds.

export type RunState = 'running' | 'ok' | 'warning' | 'error' | 'unknown';
export type JobKind = 'backup' | 'gc' | 'prune' | 'verify' | 'sync';

export const JOB_KINDS: readonly JobKind[] = ['backup', 'gc', 'prune', 'verify', 'sync'];

/** Where a snapshot lives: PBS instance → datastore → namespace ('' = root). */
export interface Location {
  pbs: string;
  datastore: string;
  ns: string;
}

export interface Progress {
  /** 0..1 */
  fraction: number;
  /** Short German description, e.g. "Phase 2: Aufräumen" or "3 von 9 Gästen". */
  label?: string;
}

/** Result of one guest inside a vzdump task. */
export interface GuestResult {
  vmid: number;
  state: RunState;
  duration?: number;
  message?: string;
}

/** One task (UPID) on a PVE node or a PBS. */
export interface TaskRun {
  instance: string;
  source: 'pve' | 'pbs';
  node: string;
  upid: string;
  kind: JobKind;
  /** Raw worker type, e.g. "vzdump", "garbage_collection", "verificationjob". */
  type: string;
  /** Raw worker id, unescaped. */
  workerId: string;
  jobKey?: string;
  user: string;
  start: number;
  end?: number;
  state: RunState;
  /** Raw status text, e.g. "OK", "WARNINGS: 2", error message. */
  statusText: string;
  progress?: Progress;
  guests?: GuestResult[];
}

/**
 * One scheduled execution of a job. PVE cluster backup jobs start one task per
 * node, so a run can consist of several tasks.
 */
export interface JobRun {
  start: number;
  end?: number;
  state: RunState;
  statusText: string;
  tasks: TaskRun[];
  progress?: Progress;
}

export interface Job {
  /** Stable key, e.g. "pve:homelab:backup:backup-ce5da311-f408", "pbs:main:sync:sync-remote". */
  key: string;
  kind: JobKind;
  source: 'pve' | 'pbs';
  instance: string;
  id: string;
  label: string;
  /** Datastore, storage or "ds-offsite → ds-remote". */
  target: string;
  schedule?: string;
  enabled: boolean;
  nextRun?: number;
  /** Where nextRun comes from: the API or our own calendar evaluation. */
  nextRunSource?: 'api' | 'computed';
  lastRun?: JobRun;
  current?: JobRun;
  /** Extra facts shown in the detail view (retention, filters, …). */
  details: { label: string; value: string }[];
}

/** 'unknown': snapshot lists of at least one PBS are missing (not reachable yet). */
export type GuestHealth = 'ok' | 'stale' | 'none' | 'unscheduled' | 'unknown';

export interface Guest {
  /** PVE instance (cluster) the guest belongs to. */
  instance: string;
  vmid: number;
  name: string;
  type: 'qemu' | 'lxc';
  node: string;
  status: string;
  template: boolean;
  /** Keys of enabled PVE backup jobs that include this guest. */
  jobs: string[];
  latest?: number;
  snapshotCount: number;
  locations: Location[];
  health: GuestHealth;
  /**
   * Set when every job of the guest writes to a storage without PBS (e.g.
   * vzdump to NFS). Health and `latest` then come from the last successful
   * vzdump run instead of snapshots, which are not visible there.
   */
  externalStorages?: string[];
  /** Threshold in hours that applies to this guest. */
  staleHours: number;
  issues: string[];
}

export interface Snapshot {
  type: 'vm' | 'ct' | 'host';
  id: string;
  time: number;
  location: Location;
  size?: number;
  verify: 'ok' | 'failed' | 'none';
  verifyUpid?: string;
  protected: boolean;
  encrypted: boolean;
  comment?: string;
  owner?: string;
  /** Same (type, id, time) found at other locations. */
  copies: Location[];
  /** Sync jobs that read from this snapshot's location. */
  syncedBy: string[];
}

export interface OrphanGroup {
  type: 'vm' | 'ct';
  id: string;
  locations: { location: Location; count: number; last: number }[];
  last: number;
  count: number;
}

export interface DatastoreInfo {
  pbs: string;
  store: string;
  comment?: string;
  total?: number;
  used?: number;
  avail?: number;
  estimatedFull?: number;
  namespaces: string[];
}

export type SourceState = 'ok' | 'stale' | 'down' | 'pending';

export interface SourceStatus {
  instance: string;
  source: 'pve' | 'pbs';
  label: string;
  state: SourceState;
  lastOk?: number;
  error?: string;
  /** Parts that currently fail, e.g. "Snapshots ds-remote" (state stale/down). */
  failing?: string[];
  /**
   * Age of the oldest data among the failing parts: their last successful
   * update. Missing while a failing part never succeeded.
   */
  dataAsOf?: number;
  /** Endpoint currently in use (PVE fails over between nodes). */
  endpoint?: string;
  version?: string;
  /** Per-node state for PVE. */
  nodes?: { node: string; online: boolean }[];
}

export interface StatusResponse {
  now: number;
  generatedAt: number;
  mock: boolean;
  user?: string;
  displayTimeZone: string;
  /** FOOTER_TEXT, empty = none. */
  footerText: string;
  staleHours: number;
  sources: SourceStatus[];
  counts: {
    running: number;
    jobs: Record<RunState, number>;
    guests: Record<GuestHealth, number>;
    orphans: number;
  };
}

export interface JobsResponse {
  generatedAt: number;
  jobs: Job[];
  running: TaskRun[];
  datastores: DatastoreInfo[];
}

export interface TasksResponse {
  generatedAt: number;
  tasks: TaskRun[];
  total: number;
  /** Oldest task start the archives currently cover. */
  oldest?: number;
}

export interface GuestsResponse {
  generatedAt: number;
  guests: Guest[];
}

export interface GuestSnapshotsResponse {
  generatedAt: number;
  guest?: Guest;
  snapshots: Snapshot[];
}

export interface OrphansResponse {
  generatedAt: number;
  orphans: OrphanGroup[];
}

export interface TaskLogResponse {
  upid: string;
  total: number;
  start: number;
  lines: string[];
}

export interface NotesResponse {
  notes: string;
}

export interface ThemeInfo {
  id: string;
  label: string;
  /** Folder in THEMES_DIR instead of a built-in theme. */
  custom: boolean;
  themeColor?: { light?: string; dark?: string };
}

export interface ThemesResponse {
  /** THEME, or neutral if that theme does not exist. */
  default: string;
  themes: ThemeInfo[];
}

export type AuthMode = 'login' | 'proxy' | 'setup' | 'open' | 'locked';

export interface AuthMeResponse {
  /**
   * login: own login (local users and/or OIDC)
   * proxy: no own login, only a reverse proxy (TRUSTED_PROXIES) in front; everybody behind it is admin
   * setup: fresh installation, the first visitor from a private network creates the admin
   * open:  demo mode (MOCK) without login
   * locked: saved settings unusable and no login left; closed until repaired on the server
   */
  mode: AuthMode;
  /** The monitor has its own login (local and/or OIDC). */
  required: boolean;
  authenticated: boolean;
  user?: string;
  admin?: boolean;
  method?: 'local' | 'oidc' | 'proxy' | 'token';
  /** Setup mode: this client may create the admin (private network). */
  setupAllowed?: boolean;
  methods: {
    /** Local login configured and switched on. */
    local: boolean;
    oidc?: { label: string };
  };
}

export type SettingsSection = 'access' | 'oidc' | 'display' | 'evaluation' | 'advanced';

export interface SettingsField {
  key: string;
  section: SettingsSection;
  label: string;
  kind: 'text' | 'number' | 'select' | 'secret' | 'list';
  help?: string;
  placeholder?: string;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  /** Value used when nothing is set. */
  default?: string;
  /** Shown under "Erweitert" of its section. */
  advanced?: boolean;
  /** Unit shown inside the field, e.g. "Sekunden". */
  unit?: string;
  /** Sub-heading inside the section; consecutive fields with the same group share it. */
  group?: string;
  /** Documentation: file in docs/ plus anchor, e.g. "settings.md#veraltet-nach". */
  doc?: string;
}

export interface SettingsFieldState extends SettingsField {
  /** Effective value (never for secrets). */
  value: string;
  /** Set in the environment: wins, cannot be changed in the UI. */
  locked: boolean;
  /** Secrets: a value is set (environment or UI). */
  secretSet?: boolean;
}

export interface InstanceEndpoint {
  url: string;
  /** SHA-256, "AA:BB:…"; empty = system CAs. */
  fingerprint: string;
}

export interface InstanceSettings {
  id: string;
  label: string;
  endpoints: InstanceEndpoint[];
  tokenId: string;
  secretSet: boolean;
  /** Defined in the environment: read-only in the UI. */
  locked: boolean;
}

export interface InstanceInput {
  id: string;
  label: string;
  endpoints: InstanceEndpoint[];
  tokenId: string;
  /** New secret; omitted = keep the stored one (only while the endpoints stay the same). */
  secret?: string;
}

export interface UserInfo {
  name: string;
  role: 'admin' | 'viewer';
  /** From AUTH_LOCAL_USER (environment): cannot be changed in the UI. */
  env?: boolean;
}

export interface ThemeAdminInfo extends ThemeInfo {
  /** Uploaded in the UI (DATA_DIR/themes): can be deleted there. */
  removable: boolean;
}

export interface SettingsView {
  /** DATA_DIR is writable; otherwise nothing can be saved. */
  writable: boolean;
  dataDir: string;
  /** Saved values were invalid at start; the monitor runs with the environment only. */
  configError?: string;
  mode: AuthMode;
  fields: SettingsFieldState[];
  instances: {
    pve: InstanceSettings[];
    pbs: InstanceSettings[];
    /** PVE_INSTANCES / PBS_INSTANCES set in the environment: list fixed. */
    pveLocked: boolean;
    pbsLocked: boolean;
  };
  users: UserInfo[];
  localLoginEnabled: boolean;
  oidcConfigured: boolean;
  themes: ThemeAdminInfo[];
  /** IP of this request as the monitor sees it (for TRUSTED_PROXIES). */
  clientIp: string;
  mock: boolean;
}

export interface SettingsUpdate {
  /** Field values; null or '' = remove (back to default). Secrets: null = remove, string = new. */
  values?: Record<string, string | null>;
  instances?: { pve?: InstanceInput[]; pbs?: InstanceInput[] };
  localLoginEnabled?: boolean;
}

export interface InstanceTestRequest {
  type: 'pve' | 'pbs';
  endpoints: InstanceEndpoint[];
  tokenId: string;
  secret?: string;
  /** Use the stored secret of this instance when no secret is given (only for its saved endpoints). */
  id?: string;
}

export interface InstanceTestResult {
  ok: boolean;
  /** Per endpoint: version or error. */
  results: { url: string; ok: boolean; version?: string; error?: string }[];
}

export interface FingerprintResult {
  fingerprint: string;
  subject?: string;
  issuer?: string;
  validTo?: string;
  selfSigned: boolean;
}

// ---- API tokens ----

export interface ApiTokenInfo {
  id: string;
  name: string;
  /** read: all GET endpoints; admin: also settings, notifications, refresh. */
  role: 'read' | 'admin';
  created: number;
  expires?: number;
  lastUsed?: number;
}

export interface ApiTokensResponse {
  tokens: ApiTokenInfo[];
}

export interface ApiTokenCreated extends ApiTokensResponse {
  /** Shown exactly once. */
  token: string;
  info: ApiTokenInfo;
}

/** GET /api/v1/summary: traffic light for dashboards. */
export interface SummaryResponse {
  /** ok: nothing to do; warning: warnings or partly stale data; error: failed job, stale guest or source down. */
  status: 'ok' | 'warning' | 'error';
  generatedAt: number;
  sources: { total: number; ok: number; down: number };
  guests: { total: number } & Record<GuestHealth, number>;
  jobs: { total: number } & Record<RunState, number>;
  running: number;
  orphans: number;
  /** Newest snapshot of any guest. */
  lastBackup?: number;
  problems: { type: 'source' | 'job' | 'guest'; severity: 'warning' | 'error'; text: string }[];
}
