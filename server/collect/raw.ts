// Raw data per instance as collected from the APIs. The collector fills these,
// the aggregation turns them into the view model.

import type { Progress } from '../../shared/types.ts';
import type {
  PbsDatastore,
  PbsGcStatus,
  PbsPruneJob,
  PbsRemote,
  PbsSnapshot,
  PbsSyncJob,
  PbsTask,
  PbsUsage,
  PbsVerifyJob,
  PveBackupJob,
  PveNode,
  PveResource,
  PveStorage,
  PveTask,
} from '../clients/types.ts';
import type { VzdumpSummary } from '../domain/logparse.ts';

export interface PveRaw {
  id: string;
  label: string;
  version?: string;
  nodes?: PveNode[];
  guests?: PveResource[];
  jobs?: PveBackupJob[];
  storages?: PveStorage[];
  /** Members of pool-based jobs, from included_volumes. */
  poolMembers: Map<string, number[]>;
  tasks: Map<string, PveTask>;
  /** Nodes whose task list was read at least once. */
  taskNodes: Set<string>;
  /** Parsed vzdump logs by UPID (final for finished tasks, latest for running ones). */
  summaries: Map<string, VzdumpSummary>;
}

export interface PbsSnapshotSet {
  ns: string;
  snapshots: PbsSnapshot[];
}

export interface PbsRaw {
  id: string;
  label: string;
  /** Host part of the endpoint, used to map PVE storages and remotes. */
  host: string;
  fingerprint?: string;
  version?: string;
  datastores?: PbsDatastore[];
  usage?: PbsUsage[];
  namespaces: Map<string, string[]>;
  snapshots: Map<string, PbsSnapshotSet[]>;
  gc?: PbsGcStatus[];
  prune?: PbsPruneJob[];
  verify?: PbsVerifyJob[];
  sync?: PbsSyncJob[];
  remotes?: PbsRemote[];
  tasks: Map<string, PbsTask>;
  /** Progress of running tasks by UPID. */
  progress: Map<string, Progress>;
}

export function emptyPve(id: string, label: string): PveRaw {
  return { id, label, poolMembers: new Map(), tasks: new Map(), taskNodes: new Set(), summaries: new Map() };
}

export function emptyPbs(id: string, label: string, host: string, fingerprint?: string): PbsRaw {
  const raw: PbsRaw = { id, label, host, namespaces: new Map(), snapshots: new Map(), tasks: new Map(), progress: new Map() };
  if (fingerprint) raw.fingerprint = fingerprint;
  return raw;
}
