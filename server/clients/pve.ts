import type { ApiClient } from '../http/client.ts';
import type {
  LogLine,
  LogPage,
  PveApi,
  PveBackupJob,
  PveIncludedVolumes,
  PveNode,
  PveResource,
  PveStorage,
  PveTask,
  TaskStatus,
} from './types.ts';

const enc = encodeURIComponent;

export function createPveApi(client: ApiClient): PveApi {
  return {
    get endpoint() {
      return client.endpoint;
    },
    async version() {
      return (await client.get<{ version: string; release?: string }>('/version')).data;
    },
    async nodes() {
      return (await client.get<PveNode[]>('/nodes')).data ?? [];
    },
    async resources() {
      const all = (await client.get<PveResource[]>('/cluster/resources', { type: 'vm' })).data ?? [];
      return all.filter((r) => r.type === 'qemu' || r.type === 'lxc');
    },
    async backupJobs() {
      return (await client.get<PveBackupJob[]>('/cluster/backup')).data ?? [];
    },
    async includedVolumes(jobId) {
      return (await client.get<PveIncludedVolumes>(`/cluster/backup/${enc(jobId)}/included_volumes`)).data ?? {};
    },
    async storages() {
      return (await client.get<PveStorage[]>('/storage')).data ?? [];
    },
    async tasks(node, since) {
      const result: PveTask[] = [];
      const limit = 500;
      for (let start = 0; start < 20_000; start += limit) {
        const page = await client.get<PveTask[]>(`/nodes/${enc(node)}/tasks`, {
          typefilter: 'vzdump',
          source: 'all',
          since,
          start,
          limit,
        });
        const data = page.data ?? [];
        result.push(...data);
        if (data.length < limit) break;
      }
      return result;
    },
    async taskStatus(node, upid) {
      return (await client.get<TaskStatus>(`/nodes/${enc(node)}/tasks/${enc(upid)}/status`)).data;
    },
    async taskLog(node, upid, start, limit): Promise<LogPage> {
      const res = await client.get<LogLine[]>(`/nodes/${enc(node)}/tasks/${enc(upid)}/log`, { start, limit });
      const lines = res.data ?? [];
      return { lines, total: res.total ?? start + lines.length };
    },
  };
}
