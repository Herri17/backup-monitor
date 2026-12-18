// Mock data sources for development without live access (MOCK=1).
// Based on read-only captures of the real systems (mock/fixtures), moved to
// "today" in whole days, plus injected cases the UI must be able to show:
//   - a sync job running right now, with progress
//   - a failed guest in the last local backup run (CT 107)
//   - a verify job that finished with warnings
//   - a stale guest (CT 112, last snapshot 3 days old)
//   - an orphaned group (VM 190, no longer in PVE)
//   - a protected snapshot with notes, a snapshot with failed verify
// MOCK_DOWN=pbs | pve | pve1 simulates an unreachable instance / node.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  LogLine,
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
  PveApi,
  PveBackupJob,
  PveNode,
  PveResource,
  PveStorage,
  PveTask,
} from '../clients/types.ts';
import type { PbsSource, PveSource } from '../collect/collector.ts';
import { emptyPbs, emptyPve } from '../collect/raw.ts';
import { ApiError } from '../http/client.ts';
import { nextRun } from '../schedule/calendar.ts';
import { wallTime } from '../schedule/tz.ts';

const DIR = join(import.meta.dirname, '..', '..', 'mock', 'fixtures');
const load = <T>(file: string): T => JSON.parse(readFileSync(join(DIR, file), 'utf8')) as T;

interface PveFixture {
  capturedAt: number;
  version: { version: string; release?: string };
  nodes: PveNode[];
  resources: PveResource[];
  backupJobs: PveBackupJob[];
  storages: PveStorage[];
  tasks: PveTask[];
}

interface PbsFixture {
  version: { version: string; release?: string };
  datastores: PbsDatastore[];
  usage: PbsUsage[];
  namespaces: Record<string, string[]>;
  snapshots: Record<string, PbsSnapshot[]>;
  gc: PbsGcStatus[];
  prune: PbsPruneJob[];
  verify: PbsVerifyJob[];
  sync: PbsSyncJob[];
  remotes: PbsRemote[];
  tasks: PbsTask[];
}

const TZ = 'Europe/Berlin';
const FAILED_GUEST = 107;
const STALE_GUEST = 112;
const SYNC_DURATION = 45 * 60;

const delay = () => new Promise((r) => setTimeout(r, 30 + Math.random() * 120));
const down = (what: string) => (process.env.MOCK_DOWN ?? '').split(',').includes(what);
const unreachable = (host: string) => new ApiError(`https://${host}:8007 ist nicht erreichbar`, undefined, true);

function hmsDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
}

export function createMockSources(clock: () => number = () => Math.floor(Date.now() / 1000)): { pve: PveSource[]; pbs: PbsSource[] } {
  const pveFx = load<PveFixture>('pve.json');
  const pbsFx = load<PbsFixture>('pbs.json');
  const startedAt = clock();
  // Whole days, so schedules keep their time of day. Anchored on the newest
  // task rather than the capture time: the latest nightly run then always
  // lies within the past 24 h and the demo does not look stale.
  const newest = Math.max(...pveFx.tasks.map((t) => t.endtime ?? t.starttime));
  const shift = Math.floor((startedAt - newest) / 86400) * 86400;
  const sh = (t: number | undefined) => (t === undefined ? undefined : t + shift);

  // ---- PVE ----------------------------------------------------------------
  const pveTasks: PveTask[] = pveFx.tasks.map((t) => {
    const out: PveTask = { ...t, starttime: t.starttime + shift };
    if (t.endtime !== undefined) out.endtime = t.endtime + shift;
    return out;
  });
  // Scheduled runs start within a few minutes of the job's HH:MM.
  const jobFor = (t: PveTask) =>
    pveFx.backupJobs.find((j) => {
      const m = /^(\d{1,2}):(\d{2})$/.exec(j.schedule ?? '');
      if (!m) return false;
      const w = wallTime(t.starttime * 1000, TZ);
      return Math.abs(w.hour * 60 + w.minute - (Number(m[1]) * 60 + Number(m[2]))) <= 10;
    });
  // Newest local-only run on pve1 failed for one guest.
  const failedTask = pveTasks
    .filter((t) => t.node === 'pve1' && jobFor(t)?.all)
    .sort((a, b) => b.starttime - a.starttime)[0];
  if (failedTask) failedTask.status = 'job errors';

  function vzdumpLog(t: PveTask): LogLine[] {
    const job = jobFor(t);
    const lines: string[] = [];
    if (!job) return [{ n: 1, t: `INFO: starting new backup job: vzdump ${t.id ?? ''} --storage PBS-local --mode snapshot` }];
    const excl = (job.exclude ?? '').split(',').filter(Boolean).map(Number);
    const sel = (job.vmid ?? '').split(',').filter(Boolean).map(Number);
    const all = job.all === 1 || job.all === true;
    lines.push(
      all
        ? `INFO: starting new backup job: vzdump --storage ${job.storage} --all 1 --mode snapshot --fleecing 0 --exclude ${job.exclude} --quiet 1 --notes-template '${job['notes-template'] ?? ''}' --notification-mode notification-system`
        : `INFO: starting new backup job: vzdump ${sel.join(' ')} --notification-mode notification-system --fleecing 0 --mode snapshot --notes-template '${job['notes-template'] ?? ''}' --quiet 1 --storage ${job.storage}`,
    );
    const guests = pveFx.resources
      .filter((g) => (all ? !excl.includes(g.vmid) : sel.includes(g.vmid)))
      .sort((a, b) => a.vmid - b.vmid);
    const external = guests.filter((g) => g.node !== t.node).map((g) => g.vmid);
    if (external.length) lines.push(`INFO: skip external VMs: ${external.join(', ')}`);
    let failed = false;
    for (const g of guests.filter((g) => g.node === t.node)) {
      lines.push(`INFO: Starting Backup of VM ${g.vmid} (${g.type})`, `INFO: ${g.type === 'qemu' ? 'VM' : 'CT'} Name: ${g.name}`);
      if (t === failedTask && g.vmid === FAILED_GUEST) {
        lines.push(`ERROR: Backup of VM ${g.vmid} failed - command 'lxc-freeze -n ${g.vmid}' failed: exit code 1`);
        failed = true;
        continue;
      }
      if (g.type === 'qemu') lines.push('INFO: 100% (1.3 GiB of 1.3 GiB) in 3s, read: 437.3 MiB/s, write: 377.3 MiB/s');
      lines.push(`INFO: Finished Backup of VM ${g.vmid} (${hmsDuration(7 + (g.vmid % 30))})`);
    }
    lines.push(failed ? 'INFO: Backup job finished with errors' : 'INFO: Backup job finished successfully');
    lines.push(failed ? 'TASK ERROR: job errors' : 'TASK OK');
    return lines.map((text, i) => ({ n: i + 1, t: text }));
  }

  const pveApi: PveApi = {
    endpoint: 'mock://pve1.home.arpa:8006',
    async version() {
      await delay();
      return pveFx.version;
    },
    async nodes() {
      await delay();
      if (down('pve')) throw new ApiError('https://192.0.2.3:8006 ist nicht erreichbar', undefined, true);
      return pveFx.nodes.map((n) => (down(n.node) ? { ...n, status: 'offline' } : n));
    },
    async resources() {
      await delay();
      if (down('pve')) throw new ApiError('https://192.0.2.3:8006 ist nicht erreichbar', undefined, true);
      return pveFx.resources;
    },
    async backupJobs() {
      await delay();
      if (down('pve')) throw new ApiError('https://192.0.2.3:8006 ist nicht erreichbar', undefined, true);
      const now = clock();
      return pveFx.backupJobs.map((j) => {
        const n = j.schedule ? nextRun(j.schedule, now, TZ) : undefined;
        const { 'next-run': _ignored, ...rest } = j;
        return n === undefined ? rest : { ...rest, 'next-run': n };
      });
    },
    async includedVolumes() {
      return { children: [] };
    },
    async storages() {
      await delay();
      if (down('pve')) throw new ApiError('https://192.0.2.3:8006 ist nicht erreichbar', undefined, true);
      return pveFx.storages;
    },
    async tasks(node, since) {
      await delay();
      if (down('pve') || down(node)) throw new ApiError(`Node ${node} nicht erreichbar (595)`, 595, true);
      return pveTasks.filter((t) => t.node === node && t.starttime >= since);
    },
    async taskStatus(_node, upid) {
      const t = pveTasks.find((x) => x.upid === upid);
      return t?.endtime === undefined ? { status: 'running' } : { status: 'stopped', exitstatus: t.status ?? 'OK' };
    },
    async taskLog(_node, upid, start, limit) {
      await delay();
      const t = pveTasks.find((x) => x.upid === upid);
      const lines = t ? vzdumpLog(t) : [];
      return { lines: lines.slice(start, start + limit), total: lines.length };
    },
  };

  // ---- PBS ----------------------------------------------------------------
  const pbsTasks: PbsTask[] = pbsFx.tasks.map((t) => {
    const out: PbsTask = { ...t, starttime: t.starttime + shift };
    if (t.endtime !== undefined) out.endtime = t.endtime + shift;
    return out;
  });
  const verifyWarn = pbsTasks
    .filter((t) => t.worker_type === 'verificationjob' && t.worker_id === 'ds-offsite:verify-offsite-neu')
    .sort((a, b) => b.starttime - a.starttime)[0];
  if (verifyWarn) verifyWarn.status = 'WARNINGS: 1';

  const syncStart = startedAt - 25 * 60;
  const runningSync: PbsTask = {
    upid: 'UPID:pbs:000002F8:000001DD:000000C1:6AD5AA00:syncjob:\\x2d\\x3ads\\x2doffsite\\x3ads\\x2dremote\\x3a\\x3async\\x2dremote:root@pam:',
    node: 'localhost',
    pid: 760,
    worker_type: 'syncjob',
    worker_id: '-:ds-offsite:ds-remote::sync-remote',
    user: 'root@pam',
    starttime: syncStart,
  } as PbsTask;
  const syncState = (): PbsTask => {
    const now = clock();
    if (now - syncStart < SYNC_DURATION) return runningSync;
    return { ...runningSync, endtime: syncStart + SYNC_DURATION, status: 'OK' };
  };

  const snapshots = new Map<string, PbsSnapshot[]>();
  for (const [store, list] of Object.entries(pbsFx.snapshots)) {
    const shifted = list
      .map((s) => ({ ...s, 'backup-time': s['backup-time'] + shift }))
      .filter((s) => !(s['backup-type'] === 'ct' && s['backup-id'] === String(STALE_GUEST) && s['backup-time'] > startedAt - 3 * 86400));
    snapshots.set(store, shifted);
  }
  const local = snapshots.get('ds-local') ?? [];
  if (failedTask) {
    // The failed guest has no snapshot from that run.
    const from = failedTask.starttime;
    const to = (failedTask.endtime ?? from) + 600;
    snapshots.set(
      'ds-local',
      local.filter((s) => !(s['backup-id'] === String(FAILED_GUEST) && s['backup-time'] >= from && s['backup-time'] <= to)),
    );
  }
  const localList = snapshots.get('ds-local') ?? [];
  const oldest104 = localList.filter((s) => s['backup-id'] === '104').sort((a, b) => a['backup-time'] - b['backup-time'])[0];
  if (oldest104) oldest104.verification = { state: 'failed' };
  for (let i = 0; i < 3; i++) {
    localList.push({
      'backup-type': 'vm',
      'backup-id': '190',
      'backup-time': startedAt - (40 + i * 7) * 86400,
      size: 21_474_836_480 + i * 1_000_000,
      comment: 'daily - testsystem-alt',
      owner: 'backup@pbs!pve',
      protected: false,
      verification: { state: 'ok' },
      files: [{ filename: 'drive-scsi0.img.fidx', 'crypt-mode': 'encrypt', size: 21_474_836_480 }],
    });
  }
  const offsite = snapshots.get('ds-offsite') ?? [];
  const oldest113 = offsite.filter((s) => s['backup-id'] === '113').sort((a, b) => a['backup-time'] - b['backup-time'])[0];
  if (oldest113) {
    oldest113.protected = true;
    oldest113.comment = 'Vor dem App-Update';
  }

  const pbsHost = '192.0.2.5';
  const guardPbs = async () => {
    await delay();
    if (down('pbs')) throw unreachable(pbsHost);
  };
  const withNextRun = <T extends { schedule?: string; 'next-run'?: number }>(list: T[]): T[] => {
    const now = clock();
    return list.map((j) => {
      const n = j.schedule ? nextRun(j.schedule, now, TZ) : undefined;
      return n === undefined ? j : { ...j, 'next-run': n };
    });
  };
  const shiftStatus = <T extends { 'last-run-endtime'?: number }>(list: T[]): T[] =>
    list.map((j) => (j['last-run-endtime'] === undefined ? j : { ...j, 'last-run-endtime': sh(j['last-run-endtime'])! }));

  const logs: Record<string, LogLine[]> = {};
  const logFor = (type: string): LogLine[] => (logs[type] ??= type === 'syncjob' || type === 'verificationjob' || type === 'prunejob' || type === 'garbage_collection' ? load<LogLine[]>(`logs/${type}.json`) : []);

  const pbsApi: PbsApi = {
    endpoint: `mock://${pbsHost}:8007`,
    async version() {
      await guardPbs();
      return pbsFx.version as { version: string; release?: string };
    },
    async datastores() {
      await guardPbs();
      return pbsFx.datastores;
    },
    async usage() {
      await guardPbs();
      return pbsFx.usage.map((u) => (u['estimated-full-date'] ? { ...u, 'estimated-full-date': u['estimated-full-date'] + shift } : u));
    },
    async namespaces(store) {
      await guardPbs();
      return pbsFx.namespaces[store] ?? [''];
    },
    async snapshots(store, ns) {
      await guardPbs();
      return ns === '' ? (snapshots.get(store) ?? []) : [];
    },
    async notes(store, _ns, type, id, time) {
      await guardPbs();
      const s = snapshots.get(store)?.find((x) => x['backup-type'] === type && x['backup-id'] === id && x['backup-time'] === time);
      if (!s) return '';
      return s.protected ? `${s.comment ?? ''}\nGeschützt, bis die App sauber läuft.\nNicht vor dem 01.12. löschen.` : (s.comment ?? '');
    },
    async gc() {
      await guardPbs();
      return withNextRun(shiftStatus(pbsFx.gc));
    },
    async pruneJobs() {
      await guardPbs();
      return withNextRun(shiftStatus(pbsFx.prune));
    },
    async verifyJobs() {
      await guardPbs();
      return withNextRun(shiftStatus(pbsFx.verify)).map((v) =>
        v.id === 'verify-offsite-neu' && verifyWarn ? { ...v, 'last-run-state': 'WARNINGS: 1', 'last-run-upid': verifyWarn.upid } : v,
      );
    },
    async syncJobs() {
      await guardPbs();
      return withNextRun(shiftStatus(pbsFx.sync));
    },
    async remotes() {
      await guardPbs();
      return pbsFx.remotes;
    },
    async tasks(since) {
      await guardPbs();
      return [...pbsTasks, syncState()].filter((t) => t.starttime >= since);
    },
    async taskStatus(upid) {
      await guardPbs();
      if (upid === runningSync.upid) {
        const s = syncState();
        return s.endtime === undefined ? { status: 'running' } : { status: 'stopped', exitstatus: 'OK' };
      }
      const t = pbsTasks.find((x) => x.upid === upid);
      return t?.endtime === undefined ? { status: 'running' } : { status: 'stopped', exitstatus: t.status ?? 'OK' };
    },
    async taskLog(upid, start, limit) {
      await guardPbs();
      const t = upid === runningSync.upid ? syncState() : pbsTasks.find((x) => x.upid === upid);
      let lines = t ? logFor(t.worker_type) : [];
      if (t && t.endtime === undefined) {
        // Reveal the sample log gradually, without the final "TASK OK".
        const frac = Math.min(0.97, (clock() - t.starttime) / SYNC_DURATION);
        lines = lines.slice(0, Math.max(3, Math.floor((lines.length - 1) * frac)));
      } else if (t?.status && t.status !== 'OK' && lines.length) {
        lines = [...lines.slice(0, -1), { n: lines.length, t: t.status.startsWith('WARN') ? 'TASK WARNINGS: 1' : `TASK ERROR: ${t.status}` }];
      }
      return { lines: lines.slice(start, start + limit), total: lines.length };
    },
  };

  return {
    pve: [{ raw: emptyPve('homelab', 'PVE-Homelab'), api: pveApi }],
    pbs: [{ raw: emptyPbs('main', 'pbs', pbsHost), api: pbsApi }],
  };
}
