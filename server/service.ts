// View model cache and on-demand lookups (task logs, snapshot notes).
// Logs and notes are only fetched for UPIDs/snapshots the collector knows,
// so the API cannot be used to probe arbitrary paths on PVE/PBS.

import type { GuestHealth, RunState, StatusResponse, TaskLogResponse, TaskRun } from '../shared/types.ts';
import { tailLog, type Collector } from './collect/collector.ts';
import type { Config } from './config.ts';
import { aggregate, jobState, type Model } from './domain/aggregate.ts';

export interface CachedModel extends Model {
  generatedAt: number;
  knownTasks: Map<string, TaskRun>;
  knownUpids: Set<string>;
}

const MODEL_MAX_AGE = 30;
const LOG_CACHE_SIZE = 200;
const LOG_TTL_FINISHED = 600;
const LOG_TTL_RUNNING = 5;
const NOTES_TTL = 300;

class TtlCache<V> {
  private readonly map = new Map<string, { value: V; until: number }>();
  private readonly size: number;
  constructor(size: number) {
    this.size = size;
  }
  get(key: string, now: number): V | undefined {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (e.until < now) {
      this.map.delete(key);
      return undefined;
    }
    return e.value;
  }
  set(key: string, value: V, until: number): void {
    this.map.delete(key);
    this.map.set(key, { value, until });
    while (this.map.size > this.size) this.map.delete(this.map.keys().next().value!);
  }
}

export class LookupError extends Error {
  readonly status: 400 | 404 | 502;
  constructor(message: string, status: 400 | 404 | 502) {
    super(message);
    this.status = status;
  }
}

export class Service {
  private readonly config: Config;
  private readonly collector: Collector;
  private readonly clock: () => number;
  private cache: { revision: number; model: CachedModel } | undefined;
  private readonly logs = new TtlCache<TaskLogResponse>(LOG_CACHE_SIZE);
  private readonly notes = new TtlCache<string>(LOG_CACHE_SIZE);

  constructor(config: Config, collector: Collector, clock: () => number = () => Math.floor(Date.now() / 1000)) {
    this.config = config;
    this.collector = collector;
    this.clock = clock;
  }

  model(): CachedModel {
    const now = this.clock();
    const c = this.cache;
    if (c && c.revision === this.collector.revision && now - c.model.generatedAt < MODEL_MAX_AGE) return c.model;
    const m = aggregate(
      this.collector.pve.map((s) => s.raw),
      this.collector.pbs.map((s) => s.raw),
      {
        now,
        scheduleTimeZone: this.config.scheduleTimeZone,
        staleHours: this.config.staleHours,
        staleOverrides: this.config.staleOverrides,
      },
    );
    const knownTasks = new Map<string, TaskRun>();
    for (const t of m.tasks) knownTasks.set(t.upid, t);
    for (const j of m.jobs) for (const r of [j.lastRun, j.current]) for (const t of r?.tasks ?? []) if (t.upid) knownTasks.set(t.upid, t);
    const knownUpids = new Set(knownTasks.keys());
    for (const list of m.snapshotsByGroup.values()) for (const s of list) if (s.verifyUpid) knownUpids.add(s.verifyUpid);
    const model: CachedModel = { ...m, generatedAt: now, knownTasks, knownUpids };
    this.cache = { revision: this.collector.revision, model };
    return model;
  }

  status(user: string | undefined): StatusResponse {
    const m = this.model();
    const jobs: Record<RunState, number> = { running: 0, ok: 0, warning: 0, error: 0, unknown: 0 };
    for (const j of m.jobs) if (j.enabled || j.current) jobs[jobState(j)]++;
    const guests: Record<GuestHealth, number> = { ok: 0, stale: 0, none: 0, unscheduled: 0, unknown: 0 };
    for (const g of m.guests) guests[g.health]++;
    const res: StatusResponse = {
      now: this.clock(),
      generatedAt: m.generatedAt,
      mock: this.config.mock,
      displayTimeZone: this.config.displayTimeZone,
      footerText: this.config.footerText,
      staleHours: this.config.staleHours,
      sources: this.collector.status(),
      counts: { running: m.running.length, jobs, guests, orphans: m.orphans.length },
    };
    if (user) res.user = user;
    return res;
  }

  async taskLog(source: string, instance: string, upid: string, tail: number): Promise<TaskLogResponse> {
    const m = this.model();
    const task = m.knownTasks.get(upid);
    // Verify UPIDs of snapshots are PBS tasks that may be older than the history.
    const pbsVerify = !task && source === 'pbs' && m.knownUpids.has(upid);
    if ((!task || task.source !== source || task.instance !== instance) && !pbsVerify) {
      throw new LookupError('Unbekannter Task', 404);
    }
    const now = this.clock();
    const key = `${source}|${instance}|${upid}|${tail}`;
    const cached = this.logs.get(key, now);
    if (cached) return cached;
    let page;
    try {
      if (source === 'pve') {
        const s = this.collector.pve.find((p) => p.raw.id === instance);
        if (!s || !task) throw new LookupError('Unbekannte Instanz', 404);
        page = await tailLog((st, l) => s.api.taskLog(task.node, upid, st, l), tail);
      } else {
        const s = this.collector.pbs.find((p) => p.raw.id === instance);
        if (!s) throw new LookupError('Unbekannte Instanz', 404);
        page = await tailLog((st, l) => s.api.taskLog(upid, st, l), tail);
      }
    } catch (e) {
      if (e instanceof LookupError) throw e;
      throw new LookupError(`Log nicht abrufbar: ${e instanceof Error ? e.message : String(e)}`, 502);
    }
    const res: TaskLogResponse = {
      upid,
      total: page.total,
      start: page.lines[0]?.n !== undefined ? page.lines[0].n - 1 : 0,
      lines: page.lines.map((l) => l.t),
    };
    const running = task?.state === 'running';
    this.logs.set(key, res, now + (running ? LOG_TTL_RUNNING : LOG_TTL_FINISHED));
    return res;
  }

  async snapshotNotes(pbs: string, store: string, ns: string, type: string, id: string, time: number): Promise<string> {
    const m = this.model();
    const exists = m.snapshotsByGroup
      .get(`${type}/${id}`)
      ?.some((s) => s.time === time && s.location.pbs === pbs && s.location.datastore === store && s.location.ns === ns);
    if (!exists) throw new LookupError('Unbekannter Snapshot', 404);
    const now = this.clock();
    const key = `${pbs}|${store}|${ns}|${type}/${id}/${time}`;
    const cached = this.notes.get(key, now);
    if (cached !== undefined) return cached;
    const s = this.collector.pbs.find((p) => p.raw.id === pbs);
    if (!s) throw new LookupError('Unbekannte Instanz', 404);
    try {
      const notes = await s.api.notes(store, ns, type, id, time);
      this.notes.set(key, notes, now + NOTES_TTL);
      return notes;
    } catch (e) {
      throw new LookupError(`Notiz nicht abrufbar: ${e instanceof Error ? e.message : String(e)}`, 502);
    }
  }
}
