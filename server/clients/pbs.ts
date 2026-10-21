import type { ApiClient } from '../http/client.ts';
import type {
  LogLine,
  LogPage,
  PbsApi,
  PbsDatastore,
  PbsGcStatus,
  PbsPruneJob,
  PbsRemote,
  PbsSnapshot,
  PbsSyncJob,
  PbsTask,
  PbsUsage,
  PbsVerifyJob,
  TaskStatus,
} from './types.ts';

const enc = encodeURIComponent;
const NODE = 'localhost';

/** slowTimeoutMs: snapshot lists read every manifest and can take a minute on NFS datastores. */
export function createPbsApi(client: ApiClient, slowTimeoutMs?: number): PbsApi {
  const slow = slowTimeoutMs ? { timeoutMs: slowTimeoutMs } : undefined;
  return {
    get endpoint() {
      return client.endpoint;
    },
    async version() {
      return (await client.get<{ version: string; release?: string }>('/version')).data;
    },
    async datastores() {
      return (await client.get<PbsDatastore[]>('/admin/datastore')).data ?? [];
    },
    async usage() {
      return (await client.get<PbsUsage[]>('/status/datastore-usage')).data ?? [];
    },
    async namespaces(store) {
      const data = (await client.get<{ ns: string }[]>(`/admin/datastore/${enc(store)}/namespace`)).data ?? [];
      return data.map((n) => n.ns);
    },
    async snapshots(store, ns) {
      return (await client.get<PbsSnapshot[]>(`/admin/datastore/${enc(store)}/snapshots`, { ns: ns || undefined }, slow)).data ?? [];
    },
    async notes(store, ns, type, id, time) {
      const res = await client.get<string>(`/admin/datastore/${enc(store)}/notes`, {
        ns: ns || undefined,
        'backup-type': type,
        'backup-id': id,
        'backup-time': time,
      });
      return res.data ?? '';
    },
    async gc() {
      return (await client.get<PbsGcStatus[]>('/admin/gc')).data ?? [];
    },
    async pruneJobs() {
      return (await client.get<PbsPruneJob[]>('/admin/prune')).data ?? [];
    },
    async verifyJobs() {
      return (await client.get<PbsVerifyJob[]>('/admin/verify')).data ?? [];
    },
    async syncJobs() {
      return (await client.get<PbsSyncJob[]>('/admin/sync')).data ?? [];
    },
    async remotes() {
      return (await client.get<PbsRemote[]>('/config/remote')).data ?? [];
    },
    async tasks(since) {
      const result: PbsTask[] = [];
      const limit = 500;
      for (let start = 0; start < 20_000; start += limit) {
        const page = await client.get<PbsTask[]>(`/nodes/${NODE}/tasks`, { since, start, limit });
        const data = page.data ?? [];
        result.push(...data);
        if (data.length < limit) break;
      }
      return result;
    },
    async taskStatus(upid) {
      return (await client.get<TaskStatus>(`/nodes/${NODE}/tasks/${enc(upid)}/status`)).data;
    },
    async taskLog(upid, start, limit): Promise<LogPage> {
      const res = await client.get<LogLine[]>(`/nodes/${NODE}/tasks/${enc(upid)}/log`, { start, limit });
      const lines = res.data ?? [];
      return { lines, total: res.total ?? start + lines.length };
    },
  };
}
