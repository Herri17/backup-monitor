// Raw API shapes (only the fields we use) and the read-only interfaces the
// collector talks to. Field names follow the Proxmox APIs (verified against
// PVE 9.2 and PBS 4.2 on 2026-10-18).

export interface LogLine {
  n: number;
  t: string;
}

export interface LogPage {
  lines: LogLine[];
  total: number;
}

export interface TaskStatus {
  status: 'running' | 'stopped';
  exitstatus?: string;
}

// ---- PVE -------------------------------------------------------------------

export interface PveNode {
  node: string;
  status: string; // online | offline | unknown
}

export interface PveResource {
  vmid: number;
  name?: string;
  type: 'qemu' | 'lxc';
  node: string;
  status: string;
  template?: number;
  tags?: string;
}

export interface PveBackupJob {
  id: string;
  type?: string;
  enabled?: number | boolean;
  schedule?: string;
  /** legacy fields (PVE < 7) */
  starttime?: string;
  dow?: string;
  storage?: string;
  all?: number | boolean;
  vmid?: string;
  exclude?: string;
  pool?: string;
  node?: string;
  mode?: string;
  comment?: string;
  'next-run'?: number;
  'notes-template'?: string;
}

export interface PveStorage {
  storage: string;
  type: string;
  server?: string;
  datastore?: string;
  namespace?: string;
  fingerprint?: string;
  content?: string;
}

export interface PveTask {
  upid: string;
  node: string;
  type: string;
  id?: string;
  user: string;
  starttime: number;
  endtime?: number;
  status?: string;
}

export interface PveIncludedVolumes {
  children?: { id: number; type?: string; name?: string }[];
}

export interface PveApi {
  version(): Promise<{ version: string; release?: string }>;
  nodes(): Promise<PveNode[]>;
  resources(): Promise<PveResource[]>;
  backupJobs(): Promise<PveBackupJob[]>;
  includedVolumes(jobId: string): Promise<PveIncludedVolumes>;
  storages(): Promise<PveStorage[]>;
  tasks(node: string, since: number): Promise<PveTask[]>;
  taskStatus(node: string, upid: string): Promise<TaskStatus>;
  taskLog(node: string, upid: string, start: number, limit: number): Promise<LogPage>;
  readonly endpoint: string;
}

// ---- PBS -------------------------------------------------------------------

export interface PbsDatastore {
  store: string;
  comment?: string;
  'mount-status'?: string;
}

export interface PbsUsage {
  store: string;
  total?: number;
  used?: number;
  avail?: number;
  'estimated-full-date'?: number;
  error?: string;
}

export interface PbsSnapshot {
  'backup-type': 'vm' | 'ct' | 'host';
  'backup-id': string;
  'backup-time': number;
  size?: number;
  protected?: boolean;
  comment?: string;
  owner?: string;
  verification?: { state: 'ok' | 'failed'; upid?: string };
  files?: { filename: string; 'crypt-mode'?: string; size?: number }[];
}

export interface PbsGcStatus {
  store: string;
  schedule?: string;
  'next-run'?: number;
  'last-run-state'?: string;
  'last-run-endtime'?: number;
  duration?: number;
  upid?: string;
  'removed-bytes'?: number;
  'pending-bytes'?: number;
  'disk-bytes'?: number;
}

interface PbsJobStatusBase {
  id: string;
  store: string;
  ns?: string;
  schedule?: string;
  comment?: string;
  disable?: boolean;
  'next-run'?: number;
  'last-run-state'?: string;
  'last-run-endtime'?: number;
  'last-run-upid'?: string;
}

export interface PbsPruneJob extends PbsJobStatusBase {
  'keep-last'?: number;
  'keep-hourly'?: number;
  'keep-daily'?: number;
  'keep-weekly'?: number;
  'keep-monthly'?: number;
  'keep-yearly'?: number;
  'max-depth'?: number;
}

export interface PbsVerifyJob extends PbsJobStatusBase {
  'ignore-verified'?: boolean;
  'outdated-after'?: number;
  'max-depth'?: number;
}

export interface PbsSyncJob extends PbsJobStatusBase {
  remote?: string;
  'remote-store': string;
  'remote-ns'?: string;
  'sync-direction'?: 'pull' | 'push';
  'remove-vanished'?: boolean;
  'verified-only'?: boolean;
  'encrypted-only'?: boolean;
  'group-filter'?: string[];
  'max-depth'?: number;
  'transfer-last'?: number;
}

export interface PbsRemote {
  name: string;
  host: string;
  port?: number;
  comment?: string;
}

export interface PbsTask {
  upid: string;
  node: string;
  worker_type: string;
  worker_id?: string | null;
  user: string;
  starttime: number;
  endtime?: number;
  status?: string;
}

export interface PbsApi {
  version(): Promise<{ version: string; release?: string }>;
  datastores(): Promise<PbsDatastore[]>;
  usage(): Promise<PbsUsage[]>;
  namespaces(store: string): Promise<string[]>;
  snapshots(store: string, ns: string): Promise<PbsSnapshot[]>;
  notes(store: string, ns: string, type: string, id: string, time: number): Promise<string>;
  gc(): Promise<PbsGcStatus[]>;
  pruneJobs(): Promise<PbsPruneJob[]>;
  verifyJobs(): Promise<PbsVerifyJob[]>;
  syncJobs(): Promise<PbsSyncJob[]>;
  remotes(): Promise<PbsRemote[]>;
  tasks(since: number): Promise<PbsTask[]>;
  taskStatus(upid: string): Promise<TaskStatus>;
  taskLog(upid: string, start: number, limit: number): Promise<LogPage>;
  readonly endpoint: string;
}
