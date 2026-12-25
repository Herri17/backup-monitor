// Polls PVE and PBS in tiers and keeps the raw state in memory:
//   fast      running tasks: status, progress (only while something runs)
//   tasks     task lists, PBS job status, PVE node state
//   config    guests, backup jobs, storages, datastores, namespaces, remotes
//   snapshots snapshot lists (plus a debounced refresh after relevant tasks end)
// A failing instance keeps its last data and is reported as stale/down.

import type { SourceState, SourceStatus } from '../../shared/types.ts';
import type { LogPage, PbsApi, PbsTask, PveApi, PveTask } from '../clients/types.ts';
import type { Config } from '../config.ts';
import { pbsProgress, parseVzdumpLog } from '../domain/logparse.ts';
import { log } from '../log.ts';
import type { PbsRaw, PveRaw } from './raw.ts';

type Tier = 'fast' | 'tasks' | 'config' | 'snapshots';

interface Section {
  tier: Tier;
  ok: boolean;
  at: number;
  error?: string;
  /** Last successful run of this section, kept across failures. */
  lastOk?: number;
}

interface Health {
  sections: Map<string, Section>;
  lastOk?: number;
  version?: string;
}

export interface PveSource {
  raw: PveRaw;
  api: PveApi;
}

export interface PbsSource {
  raw: PbsRaw;
  api: PbsApi;
}

const STALE_AFTER = 15 * 60;
const FULL_TASK_REFRESH = 30 * 60;
const SUMMARY_BACKLOG_PER_CYCLE = 6;
/** PBS task types whose end changes snapshot lists or verify states. */
const SNAPSHOT_RELEVANT = new Set(['backup', 'syncjob', 'sync', 'prunejob', 'prune', 'verificationjob', 'verify', 'verify_group', 'verify_snapshot']);

export class Collector {
  readonly pve: PveSource[];
  readonly pbs: PbsSource[];
  private readonly config: Config;
  private readonly clock: () => number;
  private readonly health = new Map<string, Health>();
  private readonly timers = new Map<Tier, NodeJS.Timeout>();
  private readonly busy = new Set<Tier>();
  private readonly lastFullTaskRefresh = new Map<string, number>();
  private snapshotRefresh: NodeJS.Timeout | undefined;
  private stopped = false;
  /** Increments on every data change; consumers cache derived data per revision. */
  revision = 0;
  lastUpdate = 0;

  constructor(config: Config, pve: PveSource[], pbs: PbsSource[], clock: () => number = () => Math.floor(Date.now() / 1000)) {
    this.config = config;
    this.pve = pve;
    this.pbs = pbs;
    this.clock = clock;
    for (const s of pve) this.health.set(`pve:${s.raw.id}`, { sections: new Map() });
    for (const s of pbs) this.health.set(`pbs:${s.raw.id}`, { sections: new Map() });
  }

  async start(): Promise<void> {
    // First round in dependency order, so the first page load is complete.
    await this.run('config');
    await this.run('tasks');
    await this.run('snapshots');
    await this.run('fast');
    this.schedule('fast', this.config.poll.fast);
    this.schedule('tasks', this.config.poll.tasks);
    this.schedule('config', this.config.poll.config);
    this.schedule('snapshots', this.config.poll.snapshots);
  }

  stop(): void {
    this.stopped = true;
    for (const t of this.timers.values()) clearTimeout(t);
    if (this.snapshotRefresh) clearTimeout(this.snapshotRefresh);
  }

  private schedule(tier: Tier, seconds: number): void {
    if (this.stopped) return;
    this.timers.set(
      tier,
      setTimeout(async () => {
        await this.run(tier);
        this.schedule(tier, seconds);
      }, seconds * 1000),
    );
  }

  /** Run one tier for all instances; overlapping runs of the same tier are skipped. */
  async run(tier: Tier): Promise<void> {
    if (this.busy.has(tier)) return;
    this.busy.add(tier);
    const started = this.clock();
    try {
      const jobs: Promise<void>[] = [];
      for (const s of this.pve) {
        if (tier === 'config') jobs.push(this.pveConfig(s));
        if (tier === 'tasks') jobs.push(this.pveTasks(s));
        if (tier === 'fast') jobs.push(this.pveRunning(s));
      }
      for (const s of this.pbs) {
        if (tier === 'config') jobs.push(this.pbsConfig(s));
        if (tier === 'tasks') jobs.push(this.pbsTasks(s));
        if (tier === 'snapshots') jobs.push(this.pbsSnapshots(s));
        if (tier === 'fast') jobs.push(this.pbsRunning(s));
      }
      await Promise.all(jobs);
      // Drop sections of this tier that were not part of this run (finished
      // tasks, removed datastores …), so old errors do not linger.
      for (const h of this.health.values()) {
        for (const [name, sec] of h.sections) if (sec.tier === tier && sec.at < started) h.sections.delete(name);
      }
    } finally {
      this.busy.delete(tier);
    }
  }

  // ---- bookkeeping --------------------------------------------------------

  private async section(tier: Tier, source: 'pve' | 'pbs', id: string, name: string, fn: () => Promise<void>): Promise<boolean> {
    const h = this.health.get(`${source}:${id}`)!;
    const now = this.clock();
    try {
      await fn();
      h.sections.set(name, { tier, ok: true, at: now, lastOk: now });
      h.lastOk = now;
      this.touch();
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const prev = h.sections.get(name);
      if (!prev || prev.ok || prev.error !== message) log.warn(`${source}/${id}: ${name} fehlgeschlagen`, { error: message });
      const failed: Section = { tier, ok: false, at: now, error: message };
      if (prev?.lastOk !== undefined) failed.lastOk = prev.lastOk;
      h.sections.set(name, failed);
      this.touch();
      return false;
    }
  }

  private touch(): void {
    this.revision++;
    this.lastUpdate = this.clock();
  }

  status(): SourceStatus[] {
    const now = this.clock();
    const result: SourceStatus[] = [];
    const build = (source: 'pve' | 'pbs', id: string, label: string, endpoint: string): SourceStatus => {
      const h = this.health.get(`${source}:${id}`)!;
      const sections = [...h.sections.values()];
      const failingNamed = [...h.sections].filter(([, s]) => !s.ok);
      const failing = failingNamed.map(([, s]) => s);
      let state: SourceState;
      if (sections.length === 0) state = 'pending';
      else if (failing.length === 0) state = 'ok';
      else if (h.lastOk !== undefined && failing.length < sections.length) state = 'stale';
      else if (h.lastOk !== undefined && now - h.lastOk < STALE_AFTER) state = 'stale';
      else state = 'down';
      const st: SourceStatus = { instance: id, source, label, state, endpoint };
      if (h.lastOk !== undefined) st.lastOk = h.lastOk;
      if (failingNamed.length) {
        const [name, sec] = failingNamed[0]!;
        st.failing = failingNamed.map(([n]) => n);
        if (sec.error) st.error = `${name}: ${sec.error}`;
        if (failing.every((s) => s.lastOk !== undefined)) st.dataAsOf = Math.min(...failing.map((s) => s.lastOk!));
      }
      if (h.version) st.version = h.version;
      return st;
    };
    for (const s of this.pve) {
      const st = build('pve', s.raw.id, s.raw.label, s.api.endpoint);
      if (s.raw.nodes) st.nodes = s.raw.nodes.map((n) => ({ node: n.node, online: n.status === 'online' }));
      result.push(st);
    }
    for (const s of this.pbs) result.push(build('pbs', s.raw.id, s.raw.label, s.api.endpoint));
    return result;
  }

  private scheduleSnapshotRefresh(): void {
    if (this.snapshotRefresh) return;
    this.snapshotRefresh = setTimeout(() => {
      this.snapshotRefresh = undefined;
      void this.run('snapshots');
    }, 20_000);
  }

  private since(source: string, id: string, tasks: Iterable<{ starttime: number; endtime?: number }>): { since: number; full: boolean } {
    const now = this.clock();
    const full = now - this.config.historyDays * 86400;
    const key = `${source}:${id}`;
    const last = this.lastFullTaskRefresh.get(key);
    if (last === undefined || now - last > FULL_TASK_REFRESH) {
      this.lastFullTaskRefresh.set(key, now);
      return { since: full, full: true };
    }
    let maxStart = 0;
    let minRunning = Infinity;
    for (const t of tasks) {
      maxStart = Math.max(maxStart, t.starttime);
      if (t.endtime === undefined) minRunning = Math.min(minRunning, t.starttime);
    }
    if (maxStart === 0) return { since: full, full: true };
    return { since: Math.max(full, Math.min(maxStart - 7200, minRunning - 60)), full: false };
  }

  private mergeTasks<T extends { upid: string; starttime: number; endtime?: number }>(
    map: Map<string, T>,
    incoming: T[],
    sinceFull: boolean,
    onFinish: (t: T) => void,
  ): void {
    const cutoff = this.clock() - this.config.historyDays * 86400;
    if (sinceFull) {
      const keep = new Set(incoming.map((t) => t.upid));
      for (const [upid, t] of map) if (!keep.has(upid) && t.endtime !== undefined) map.delete(upid);
    }
    for (const t of incoming) {
      const prev = map.get(t.upid);
      if (prev && prev.endtime === undefined && t.endtime !== undefined) onFinish(t);
      map.set(t.upid, t);
    }
    for (const [upid, t] of map) if (t.starttime < cutoff && t.endtime !== undefined) map.delete(upid);
  }

  // ---- PVE ----------------------------------------------------------------

  private async pveConfig({ raw, api }: PveSource): Promise<void> {
    const h = this.health.get(`pve:${raw.id}`)!;
    await Promise.all([
      this.section('config', 'pve', raw.id, 'Version', async () => {
        h.version = (await api.version()).version;
      }),
      this.section('config', 'pve', raw.id, 'Gäste', async () => {
        raw.guests = await api.resources();
      }),
      this.section('config', 'pve', raw.id, 'Backup-Jobs', async () => {
        const jobs = await api.backupJobs();
        raw.jobs = jobs;
        const members = new Map<string, number[]>();
        for (const j of jobs.filter((j) => j.pool)) {
          const inc = await api.includedVolumes(j.id);
          members.set(j.id, (inc.children ?? []).map((c) => Number(c.id)).filter(Number.isInteger));
        }
        raw.poolMembers = members;
      }),
      this.section('config', 'pve', raw.id, 'Storages', async () => {
        raw.storages = await api.storages();
      }),
    ]);
  }

  private async pveTasks(source: PveSource): Promise<void> {
    const { raw, api } = source;
    const ok = await this.section('tasks', 'pve', raw.id, 'Nodes', async () => {
      raw.nodes = await api.nodes();
    });
    if (!ok || !raw.nodes) return;
    const { since, full: sinceFull } = this.since('pve', raw.id, raw.tasks.values());
    await Promise.all(
      raw.nodes
        .filter((n) => n.status === 'online')
        .map((n) =>
          this.section('tasks', 'pve', raw.id, `Tasks ${n.node}`, async () => {
            const list = await api.tasks(n.node, since);
            const own = new Map([...raw.tasks].filter(([, t]) => t.node === n.node));
            this.mergeTasks(own, list, sinceFull, (t) => raw.summaries.delete(t.upid));
            for (const [upid, t] of raw.tasks) if (t.node === n.node && !own.has(upid)) raw.tasks.delete(upid);
            for (const [upid, t] of own) raw.tasks.set(upid, t);
            raw.taskNodes.add(n.node);
          }),
        ),
    );
    await this.pveSummaryBacklog(source);
  }

  /** Parse logs of finished vzdump tasks we have not seen yet (newest first). */
  private async pveSummaryBacklog({ raw, api }: PveSource): Promise<void> {
    const missing = [...raw.tasks.values()]
      .filter((t) => t.endtime !== undefined && !raw.summaries.has(t.upid))
      .sort((a, b) => b.starttime - a.starttime)
      .slice(0, SUMMARY_BACKLOG_PER_CYCLE);
    for (const t of missing) {
      await this.section('tasks', 'pve', raw.id, 'Task-Logs', async () => {
        const page = await api.taskLog(t.node, t.upid, 0, 10_000);
        raw.summaries.set(t.upid, parseVzdumpLog(page.lines.map((l) => l.t)));
      });
    }
  }

  private async pveRunning({ raw, api }: PveSource): Promise<void> {
    const running = [...raw.tasks.values()].filter((t) => t.endtime === undefined);
    await Promise.all(
      running.map((t) =>
        this.section('fast', 'pve', raw.id, 'Laufende Tasks', async () => {
          const st = await api.taskStatus(t.node, t.upid);
          const page = await api.taskLog(t.node, t.upid, 0, 10_000);
          raw.summaries.set(t.upid, parseVzdumpLog(page.lines.map((l) => l.t)));
          if (st.status === 'stopped') {
            const done: PveTask = { ...t, endtime: this.clock(), status: st.exitstatus ?? 'unknown' };
            raw.tasks.set(t.upid, done);
            this.scheduleSnapshotRefresh();
          }
        }),
      ),
    );
  }

  // ---- PBS ----------------------------------------------------------------

  private async pbsConfig({ raw, api }: PbsSource): Promise<void> {
    const h = this.health.get(`pbs:${raw.id}`)!;
    await Promise.all([
      this.section('config', 'pbs', raw.id, 'Version', async () => {
        h.version = (await api.version()).version;
      }),
      this.section('config', 'pbs', raw.id, 'Datastores', async () => {
        raw.datastores = await api.datastores();
        const ns = new Map<string, string[]>();
        for (const ds of raw.datastores) ns.set(ds.store, await api.namespaces(ds.store));
        raw.namespaces = ns;
      }),
      this.section('config', 'pbs', raw.id, 'Belegung', async () => {
        raw.usage = await api.usage();
      }),
      this.section('config', 'pbs', raw.id, 'Remotes', async () => {
        raw.remotes = await api.remotes();
      }),
    ]);
  }

  private async pbsTasks({ raw, api }: PbsSource): Promise<void> {
    const { since, full: sinceFull } = this.since('pbs', raw.id, raw.tasks.values());
    await Promise.all([
      this.section('tasks', 'pbs', raw.id, 'Tasks', async () => {
        const list = await api.tasks(since);
        this.mergeTasks(raw.tasks, list, sinceFull, (t) => {
          raw.progress.delete(t.upid);
          if (SNAPSHOT_RELEVANT.has(t.worker_type)) this.scheduleSnapshotRefresh();
        });
      }),
      this.section('tasks', 'pbs', raw.id, 'Job-Status', async () => {
        const [gc, prune, verify, sync] = await Promise.all([api.gc(), api.pruneJobs(), api.verifyJobs(), api.syncJobs()]);
        raw.gc = gc;
        raw.prune = prune;
        raw.verify = verify;
        raw.sync = sync;
      }),
    ]);
  }

  private async pbsSnapshots({ raw, api }: PbsSource): Promise<void> {
    if (!raw.datastores) return;
    for (const ds of raw.datastores) {
      await this.section('snapshots', 'pbs', raw.id, `Snapshots ${ds.store}`, async () => {
        const sets = [];
        for (const ns of raw.namespaces.get(ds.store) ?? ['']) {
          sets.push({ ns, snapshots: await api.snapshots(ds.store, ns) });
        }
        raw.snapshots.set(ds.store, sets);
      });
    }
    for (const store of [...raw.snapshots.keys()]) {
      if (!raw.datastores.some((d) => d.store === store)) raw.snapshots.delete(store);
    }
  }

  private async pbsRunning({ raw, api }: PbsSource): Promise<void> {
    const running = [...raw.tasks.values()].filter((t) => t.endtime === undefined);
    await Promise.all(
      running.map((t) =>
        this.section('fast', 'pbs', raw.id, 'Laufende Tasks', async () => {
          const st = await api.taskStatus(t.upid);
          const tail = await tailLog((s, l) => api.taskLog(t.upid, s, l), 60);
          const p = pbsProgress(t.worker_type, tail.lines.map((l) => l.t));
          if (p) raw.progress.set(t.upid, p);
          if (st.status === 'stopped') {
            const done: PbsTask = { ...t, endtime: this.clock(), status: st.exitstatus ?? 'unknown' };
            raw.tasks.set(t.upid, done);
            raw.progress.delete(t.upid);
            if (SNAPSHOT_RELEVANT.has(t.worker_type)) this.scheduleSnapshotRefresh();
          }
        }),
      ),
    );
  }
}

/** Last `n` lines of a task log (two requests: total, then the tail). */
export async function tailLog(fetchPage: (start: number, limit: number) => Promise<LogPage>, n: number): Promise<LogPage> {
  const head = await fetchPage(0, 1);
  if (head.total <= 1) return head;
  const start = Math.max(0, head.total - n);
  return fetchPage(start, n);
}
