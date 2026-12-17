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

export interface AuthMeResponse {
  /** The monitor has its own login (local and/or OIDC). */
  required: boolean;
  authenticated: boolean;
  user?: string;
  admin?: boolean;
  method?: 'local' | 'oidc';
  methods: {
    /** Local login configured and switched on. */
    local: boolean;
    oidc?: { label: string };
  };
}

export interface SettingsResponse {
  localLoginEnabled: boolean;
  localConfigured: boolean;
  oidcConfigured: boolean;
  /** DATA_DIR can be written (otherwise the switch cannot be saved). */
  writable: boolean;
}
