// Pure aggregation: raw API data of all instances → view model.
// Matching between PVE and PBS happens via backup type + VMID
// (qemu ↔ vm, lxc ↔ ct).

import type {
  DatastoreInfo,
  Guest,
  GuestHealth,
  Job,
  JobRun,
  Location,
  OrphanGroup,
  RunState,
  Snapshot,
  TaskRun,
} from '../../shared/types.ts';
import type { PbsSyncJob, PbsTask, PveBackupJob, PveResource, PveStorage, PveTask } from '../clients/types.ts';
import type { PbsRaw, PveRaw } from '../collect/raw.ts';
import { nextRun, occurredBetween, validateCalendarEvent } from '../schedule/calendar.ts';
import { vzdumpProgress, type VzdumpCommand, type VzdumpSummary } from './logparse.ts';
import { kindOfWorker, taskState, worstFinished, worstState } from './status.ts';
import { parseUpid } from './upid.ts';

export interface AggregateOptions {
  now: number;
  scheduleTimeZone: string;
  staleHours: number;
  staleOverrides: Map<number, number>;
}

export interface Model {
  jobs: Job[];
  tasks: TaskRun[];
  running: TaskRun[];
  guests: Guest[];
  /** Snapshots by "vm/101" / "ct/105". */
  snapshotsByGroup: Map<string, Snapshot[]>;
  orphans: OrphanGroup[];
  datastores: DatastoreInfo[];
}

const RUN_GROUP_WINDOW = 15 * 60;

const groupKey = (type: string, id: string | number) => `${type}/${id}`;
const backupTypeOf = (t: 'qemu' | 'lxc') => (t === 'qemu' ? 'vm' : 'ct');
const isEnabled = (v: number | boolean | undefined) => v === undefined || v === true || v === 1;
const ids = (v: string | undefined) =>
  (v ?? '')
    .split(/[,\s]+/)
    .filter(Boolean)
    .map(Number)
    .filter((n) => Number.isInteger(n));
const sameSet = (a: number[], b: number[]) => a.length === b.length && a.every((x) => b.includes(x));
const locKey = (l: Location) => `${l.pbs}|${l.datastore}|${l.ns}`;

// ---------------------------------------------------------------------------
// PVE backup jobs
// ---------------------------------------------------------------------------

function pveSchedule(job: PveBackupJob): string | undefined {
  if (job.schedule) return job.schedule;
  if (job.starttime) return job.dow ? `${job.dow.replace(/\s+/g, '')} ${job.starttime}` : job.starttime;
  return undefined;
}

/** Guests a vzdump job covers, computed from its selection. */
function jobGuests(job: PveBackupJob, guests: PveResource[], poolMembers: Map<string, number[]>): PveResource[] {
  const onNode = (g: PveResource) => !job.node || g.node === job.node;
  if (job.all === 1 || job.all === true) {
    const ex = ids(job.exclude);
    return guests.filter((g) => onNode(g) && !ex.includes(g.vmid) && !g.template);
  }
  if (job.vmid) {
    const sel = ids(job.vmid);
    return guests.filter((g) => onNode(g) && sel.includes(g.vmid));
  }
  if (job.pool) {
    const members = poolMembers.get(job.id) ?? [];
    return guests.filter((g) => onNode(g) && members.includes(g.vmid));
  }
  return [];
}

function selectionMatches(cmd: VzdumpCommand, job: PveBackupJob): boolean {
  if (cmd.storage !== job.storage) return false;
  if (cmd.all) return (job.all === 1 || job.all === true) && sameSet(cmd.exclude, ids(job.exclude));
  if (cmd.pool) return cmd.pool === job.pool;
  return sameSet(cmd.vmids, ids(job.vmid));
}

/** Which job started a vzdump task. Undefined = manual backup or unknown. */
export function matchVzdumpJob(
  task: PveTask,
  summary: VzdumpSummary | undefined,
  jobs: PveBackupJob[],
  tz: string,
): PveBackupJob | undefined {
  if (summary?.command) {
    const exact = jobs.filter((j) => selectionMatches(summary.command!, j));
    if (exact.length === 1) return exact[0];
    const byStorage = jobs.filter((j) => j.storage === summary.command!.storage);
    const timed = (exact.length > 1 ? exact : byStorage).filter((j) => scheduledNear(j, task.starttime, tz));
    if (timed.length === 1) return timed[0];
    if (exact.length > 1) return exact[0];
    return byStorage.length === 1 && scheduledNear(byStorage[0]!, task.starttime, tz) ? byStorage[0] : undefined;
  }
  // No log yet: scheduled tasks run as root@pam without a VMID in the UPID.
  if (task.id) return undefined;
  const timed = jobs.filter((j) => scheduledNear(j, task.starttime, tz));
  return timed.length === 1 ? timed[0] : undefined;
}

function scheduledNear(job: PveBackupJob, start: number, tz: string): boolean {
  const schedule = pveSchedule(job);
  if (!schedule || validateCalendarEvent(schedule)) return false;
  return occurredBetween(schedule, start - 600, start + 60, tz);
}

function selectionText(job: PveBackupJob): string {
  if (job.all === 1 || job.all === true) {
    const ex = ids(job.exclude);
    return ex.length ? `alle außer ${ex.join(', ')}` : 'alle Gäste';
  }
  if (job.pool) return `Pool ${job.pool}`;
  return ids(job.vmid).join(', ') || '–';
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

function pveTaskRun(inst: PveRaw, t: PveTask, jobKey: string | undefined, expected: number | undefined): TaskRun {
  const state = taskState(t.status, t.endtime);
  const summary = inst.summaries.get(t.upid);
  const run: TaskRun = {
    instance: inst.id,
    source: 'pve',
    node: t.node,
    upid: t.upid,
    kind: 'backup',
    type: t.type,
    workerId: t.id ?? '',
    user: t.user,
    start: t.starttime,
    state,
    statusText: t.status ?? 'läuft',
  };
  if (t.endtime !== undefined) run.end = t.endtime;
  if (jobKey) run.jobKey = jobKey;
  if (summary?.guests.length) run.guests = summary.guests;
  if (state === 'running' && summary) {
    const p = vzdumpProgress(summary, expected);
    if (p) run.progress = p;
  }
  return run;
}

function pbsTaskRun(inst: PbsRaw, t: PbsTask, jobKey: string | undefined): TaskRun | undefined {
  const kind = kindOfWorker('pbs', t.worker_type);
  if (!kind) return undefined;
  const state = taskState(t.status, t.endtime);
  const run: TaskRun = {
    instance: inst.id,
    source: 'pbs',
    node: inst.label,
    upid: t.upid,
    kind,
    type: t.worker_type,
    workerId: t.worker_id ?? '',
    user: t.user,
    start: t.starttime,
    state,
    statusText: t.status ?? 'läuft',
  };
  if (t.endtime !== undefined) run.end = t.endtime;
  if (jobKey) run.jobKey = jobKey;
  const progress = inst.progress.get(t.upid);
  if (state === 'running' && progress) run.progress = progress;
  return run;
}

/** Group tasks of one job into runs (one per scheduled start). */
function buildRuns(tasks: TaskRun[]): JobRun[] {
  const sorted = [...tasks].sort((a, b) => a.start - b.start);
  const runs: TaskRun[][] = [];
  for (const t of sorted) {
    const last = runs.at(-1);
    if (last && t.start - last[0]!.start <= RUN_GROUP_WINDOW) last.push(t);
    else runs.push([t]);
  }
  return runs.map((group) => {
    const states = group.map((t) => t.state);
    const running = states.includes('running');
    const run: JobRun = {
      start: group[0]!.start,
      state: running ? 'running' : worstState(states),
      statusText: running ? 'läuft' : summarizeStatus(group),
      tasks: group,
    };
    if (!running) run.end = Math.max(...group.map((t) => t.end ?? t.start));
    const progressing = group.filter((t) => t.progress);
    if (running && progressing.length) {
      const fraction =
        group.reduce((sum, t) => sum + (t.state === 'running' ? (t.progress?.fraction ?? 0) : 1), 0) / group.length;
      run.progress = group.length === 1 ? progressing[0]!.progress! : { fraction, label: progressing.map((t) => `${t.node}: ${t.progress!.label ?? ''}`).join(' · ') };
    }
    return run;
  });
}

function summarizeStatus(group: TaskRun[]): string {
  const texts = [...new Set(group.map((t) => t.statusText))];
  return texts.length === 1 ? texts[0]! : texts.filter((s) => s !== 'OK').join(', ');
}

function lastAndCurrent(runs: JobRun[]): { lastRun?: JobRun; current?: JobRun } {
  const result: { lastRun?: JobRun; current?: JobRun } = {};
  for (let i = runs.length - 1; i >= 0; i--) {
    const r = runs[i]!;
    if (r.state === 'running') {
      if (!result.current) result.current = r;
    } else if (!result.lastRun) {
      result.lastRun = r;
    }
    if (result.lastRun && result.current) break;
  }
  return result;
}

/** Fallback when the task archive no longer holds the last run. */
function runFromStatus(
  inst: PbsRaw,
  kind: TaskRun['kind'],
  upid: string | undefined,
  state: string | undefined,
  end: number | undefined,
  duration: number | undefined,
  jobKey: string,
): JobRun | undefined {
  if (!state && !end) return undefined;
  const parsed = upid ? parseUpid(upid) : undefined;
  const start = parsed?.start ?? (end !== undefined && duration !== undefined ? end - duration : end);
  if (start === undefined) return undefined;
  const task: TaskRun = {
    instance: inst.id,
    source: 'pbs',
    node: inst.label,
    upid: upid ?? '',
    kind,
    type: parsed?.type ?? '',
    workerId: parsed?.workerId ?? '',
    user: parsed?.user ?? '',
    start,
    state: taskState(state ?? 'unknown', end ?? start),
    statusText: state ?? 'unbekannt',
    jobKey,
  };
  if (end !== undefined) task.end = end;
  const run: JobRun = { start, state: task.state, statusText: task.statusText, tasks: [task] };
  if (end !== undefined) run.end = end;
  return run;
}

function pbsNextRun(schedule: string | undefined, apiNext: number | undefined, opts: AggregateOptions): Pick<Job, 'nextRun' | 'nextRunSource'> {
  if (apiNext !== undefined) return { nextRun: apiNext, nextRunSource: 'api' };
  if (schedule && !validateCalendarEvent(schedule)) {
    const n = nextRun(schedule, opts.now, opts.scheduleTimeZone);
    if (n !== undefined) return { nextRun: n, nextRunSource: 'computed' };
  }
  return {};
}

// ---------------------------------------------------------------------------
// Sync coverage and group filters
// ---------------------------------------------------------------------------

/** PBS group filters: "type:ct", "group:vm/100", "regex:…", optional "exclude:" prefix. */
export function groupFilterMatches(filters: string[] | undefined, type: string, id: string): boolean {
  if (!filters || filters.length === 0) return true;
  const group = `${type}/${id}`;
  const test = (f: string): boolean => {
    const [kind, ...rest] = f.split(':');
    const value = rest.join(':');
    if (kind === 'type') return value === type;
    if (kind === 'group') return value === group;
    if (kind === 'regex') {
      try {
        return new RegExp(value).test(group);
      } catch {
        return false;
      }
    }
    return false;
  };
  const includes = filters.filter((f) => !f.startsWith('exclude:'));
  const excludes = filters.filter((f) => f.startsWith('exclude:')).map((f) => f.slice('exclude:'.length));
  const included = includes.length === 0 || includes.map((f) => f.replace(/^include:/, '')).some(test);
  return included && !excludes.some(test);
}

interface SyncSource {
  key: string;
  label: string;
  source: Location;
  filters?: string[];
}

function syncSources(pbs: PbsRaw[]): SyncSource[] {
  const out: SyncSource[] = [];
  for (const inst of pbs) {
    for (const job of inst.sync ?? []) {
      const key = `pbs:${inst.id}:sync:${job.id}`;
      let source: Location | undefined;
      if (job['sync-direction'] === 'push') {
        source = { pbs: inst.id, datastore: job.store, ns: job.ns ?? '' };
      } else if (!job.remote) {
        source = { pbs: inst.id, datastore: job['remote-store'], ns: job['remote-ns'] ?? '' };
      } else {
        const remote = inst.remotes?.find((r) => r.name === job.remote);
        const other = remote ? pbs.find((p) => p.host === remote.host) : undefined;
        if (other) source = { pbs: other.id, datastore: job['remote-store'], ns: job['remote-ns'] ?? '' };
      }
      if (!source) continue;
      const entry: SyncSource = { key, label: job.id, source };
      if (job['group-filter']) entry.filters = job['group-filter'];
      out.push(entry);
    }
  }
  return out;
}

function nsCovers(sourceNs: string, ns: string): boolean {
  return sourceNs === '' || ns === sourceNs || ns.startsWith(sourceNs + '/');
}

function syncTarget(inst: PbsRaw, job: PbsSyncJob): string {
  const remote = job.remote ? `${job.remote}:` : '';
  const ns = (n: string | undefined) => (n ? `/${n}` : '');
  if (job['sync-direction'] === 'push') return `${job.store}${ns(job.ns)} → ${remote}${job['remote-store']}${ns(job['remote-ns'])}`;
  return `${remote}${job['remote-store']}${ns(job['remote-ns'])} → ${job.store}${ns(job.ns)}`;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function pbsForStorage(storage: PveStorage, pbs: PbsRaw[]): Location | undefined {
  if (storage.type !== 'pbs' || !storage.datastore) return undefined;
  const fp = storage.fingerprint?.toUpperCase();
  const inst = pbs.find((p) => (fp && p.fingerprint === fp) || (storage.server && p.host === storage.server));
  if (!inst) return undefined;
  return { pbs: inst.id, datastore: storage.datastore, ns: storage.namespace ?? '' };
}

/**
 * Start of the newest vzdump run of these jobs that backed up the guest.
 * Uses the per-guest result from the task log; a task that ended "OK" on the
 * guest's node counts as well while its log has not been read yet.
 */
function lastExternalBackup(vmid: number, node: string, jobKeys: Set<string>, tasks: TaskRun[]): number | undefined {
  let best: number | undefined;
  for (const t of tasks) {
    if (t.source !== 'pve' || !t.jobKey || !jobKeys.has(t.jobKey) || t.end === undefined) continue;
    const r = t.guests?.find((x) => x.vmid === vmid);
    const ok = r ? r.state === 'ok' || r.state === 'warning' : !t.guests?.length && t.state === 'ok' && t.node === node;
    if (ok && (best === undefined || t.start > best)) best = t.start;
  }
  return best;
}

/**
 * The task history may still hold a newer backup of the guest than `latest`:
 * after a start the task lists and logs are read step by step (newest first).
 */
function historyPending(inst: PveRaw, vmid: number, latest: number | undefined): boolean {
  if (!inst.nodes || inst.nodes.some((n) => n.status === 'online' && !inst.taskNodes.has(n.node))) return true;
  for (const t of inst.tasks.values()) {
    if (t.endtime === undefined || inst.summaries.has(t.upid)) continue;
    // a run for a single guest carries its ID
    if (t.starttime > (latest ?? 0) && (!t.id || t.id === String(vmid))) return true;
  }
  return false;
}

export function aggregate(pveList: PveRaw[], pbsList: PbsRaw[], opts: AggregateOptions): Model {
  const jobs: Job[] = [];
  const tasks: TaskRun[] = [];
  const jobRunsByKey = new Map<string, JobRun[]>();
  const jobGuestIds = new Map<string, number[]>();
  const jobTargetsPbs = new Map<string, boolean>();
  const jobStorage = new Map<string, string>();

  // ---- PVE ----------------------------------------------------------------
  for (const inst of pveList) {
    const guests = inst.guests ?? [];
    const pveJobs = (inst.jobs ?? []).filter((j) => !j.type || j.type === 'vzdump');
    const covered = new Map<string, PveResource[]>();
    for (const job of pveJobs) covered.set(job.id, jobGuests(job, guests, inst.poolMembers));

    const tasksByJob = new Map<string, TaskRun[]>();
    for (const t of inst.tasks.values()) {
      const job = matchVzdumpJob(t, inst.summaries.get(t.upid), pveJobs, opts.scheduleTimeZone);
      const key = job ? `pve:${inst.id}:backup:${job.id}` : undefined;
      const expected = job ? covered.get(job.id)!.filter((g) => g.node === t.node).length : undefined;
      const run = pveTaskRun(inst, t, key, expected);
      tasks.push(run);
      if (key) tasksByJob.set(key, [...(tasksByJob.get(key) ?? []), run]);
    }

    for (const job of pveJobs) {
      const key = `pve:${inst.id}:backup:${job.id}`;
      const schedule = pveSchedule(job);
      const enabled = isEnabled(job.enabled);
      const storage = inst.storages?.find((s) => s.storage === job.storage);
      const loc = storage ? pbsForStorage(storage, pbsList) : undefined;
      const pbsLabel = loc ? pbsList.find((p) => p.id === loc.pbs)?.label : undefined;
      const runs = buildRuns(tasksByJob.get(key) ?? []);
      jobRunsByKey.set(key, runs);
      jobGuestIds.set(key, covered.get(job.id)!.map((g) => g.vmid));
      jobTargetsPbs.set(key, storage ? storage.type === 'pbs' : true);
      if (job.storage) jobStorage.set(key, job.storage);

      const details: Job['details'] = [
        { label: 'Auswahl', value: selectionText(job) },
        { label: 'Gäste', value: String(covered.get(job.id)!.length) },
        { label: 'Modus', value: job.mode ?? 'snapshot' },
      ];
      if (job.node) details.push({ label: 'Node', value: job.node });
      if (loc) details.push({ label: 'Ziel', value: `${pbsLabel ?? loc.pbs} → ${loc.datastore}${loc.ns ? '/' + loc.ns : ''}` });

      const j: Job = {
        key,
        kind: 'backup',
        source: 'pve',
        instance: inst.id,
        id: job.id,
        label: job.comment?.trim() || job.id,
        target: job.storage ?? '–',
        enabled,
        details,
        ...lastAndCurrent(runs),
      };
      if (schedule) j.schedule = schedule;
      if (enabled) {
        if (job['next-run'] !== undefined) {
          j.nextRun = job['next-run'];
          j.nextRunSource = 'api';
        } else if (schedule && !validateCalendarEvent(schedule)) {
          const n = nextRun(schedule, opts.now, opts.scheduleTimeZone);
          if (n !== undefined) {
            j.nextRun = n;
            j.nextRunSource = 'computed';
          }
        }
      }
      jobs.push(j);
    }
  }

  // ---- PBS ----------------------------------------------------------------
  for (const inst of pbsList) {
    const pbsTasks = [...inst.tasks.values()];
    const add = (job: Omit<Job, 'lastRun' | 'current'>, mine: (t: PbsTask) => boolean, fallback: JobRun | undefined) => {
      const runs: TaskRun[] = [];
      for (const t of pbsTasks) {
        if (!mine(t)) continue;
        const r = pbsTaskRun(inst, t, job.key);
        if (r) runs.push(r);
      }
      const jr = buildRuns(runs);
      const lc = lastAndCurrent(jr);
      if (!lc.lastRun && fallback) lc.lastRun = fallback;
      jobRunsByKey.set(job.key, jr);
      jobs.push({ ...job, ...lc });
    };
    const assigned = new Set<string>();

    for (const gc of inst.gc ?? []) {
      const key = `pbs:${inst.id}:gc:${gc.store}`;
      const details: Job['details'] = [];
      if (gc['removed-bytes'] !== undefined) details.push({ label: 'Zuletzt entfernt', value: bytes(gc['removed-bytes']) });
      if (gc['pending-bytes'] !== undefined) details.push({ label: 'Ausstehend', value: bytes(gc['pending-bytes']) });
      if (gc['disk-bytes'] !== undefined) details.push({ label: 'Chunks auf Disk', value: bytes(gc['disk-bytes']) });
      const job: Omit<Job, 'lastRun' | 'current'> = {
        key,
        kind: 'gc',
        source: 'pbs',
        instance: inst.id,
        id: gc.store,
        label: `GC ${gc.store}`,
        target: gc.store,
        enabled: !!gc.schedule,
        details,
        ...(gc.schedule ? { schedule: gc.schedule } : {}),
        ...pbsNextRun(gc.schedule, gc['next-run'], opts),
      };
      add(
        job,
        (t) => {
          const mine = t.worker_type === 'garbage_collection' && t.worker_id === gc.store;
          if (mine) assigned.add(t.upid);
          return mine;
        },
        runFromStatus(inst, 'gc', gc.upid, gc['last-run-state'], gc['last-run-endtime'], gc.duration, key),
      );
    }

    const prunePerStore = new Map<string, number>();
    for (const p of inst.prune ?? []) prunePerStore.set(p.store, (prunePerStore.get(p.store) ?? 0) + 1);
    for (const p of inst.prune ?? []) {
      const key = `pbs:${inst.id}:prune:${p.id}`;
      const keep = (
        [
          ['keep-last', 'letzte'],
          ['keep-hourly', 'stündlich'],
          ['keep-daily', 'täglich'],
          ['keep-weekly', 'wöchentlich'],
          ['keep-monthly', 'monatlich'],
          ['keep-yearly', 'jährlich'],
        ] as const
      )
        .filter(([k]) => p[k] !== undefined)
        .map(([k, l]) => `${p[k]} ${l}`)
        .join(' / ');
      const details: Job['details'] = [{ label: 'Aufbewahrung', value: keep || '–' }];
      if (p.ns) details.push({ label: 'Namespace', value: p.ns });
      if (p.comment) details.push({ label: 'Kommentar', value: p.comment });
      const job: Omit<Job, 'lastRun' | 'current'> = {
        key,
        kind: 'prune',
        source: 'pbs',
        instance: inst.id,
        id: p.id,
        label: p.id,
        target: p.ns ? `${p.store}/${p.ns}` : p.store,
        enabled: !p.disable && !!p.schedule,
        details,
        ...(p.schedule ? { schedule: p.schedule } : {}),
        ...pbsNextRun(p.schedule, p['next-run'], opts),
      };
      // Prune job tasks only carry the datastore as worker id.
      const unique = prunePerStore.get(p.store) === 1;
      add(
        job,
        (t) => {
          const mine = t.worker_type === 'prunejob' && (t.upid === p['last-run-upid'] || (unique && t.worker_id?.split(':')[0] === p.store));
          if (mine) assigned.add(t.upid);
          return mine;
        },
        runFromStatus(inst, 'prune', p['last-run-upid'], p['last-run-state'], p['last-run-endtime'], undefined, key),
      );
    }

    for (const v of inst.verify ?? []) {
      const key = `pbs:${inst.id}:verify:${v.id}`;
      const details: Job['details'] = [
        {
          label: 'Umfang',
          value: v['ignore-verified']
            ? `nur neue${v['outdated-after'] ? `, erneut nach ${v['outdated-after']} Tagen` : ''}`
            : 'alle Snapshots',
        },
      ];
      if (v.ns) details.push({ label: 'Namespace', value: v.ns });
      if (v.comment) details.push({ label: 'Kommentar', value: v.comment });
      const job: Omit<Job, 'lastRun' | 'current'> = {
        key,
        kind: 'verify',
        source: 'pbs',
        instance: inst.id,
        id: v.id,
        label: v.id,
        target: v.ns ? `${v.store}/${v.ns}` : v.store,
        enabled: !v.disable && !!v.schedule,
        details,
        ...(v.schedule ? { schedule: v.schedule } : {}),
        ...pbsNextRun(v.schedule, v['next-run'], opts),
      };
      add(
        job,
        (t) => {
          const mine = t.worker_type === 'verificationjob' && (t.upid === v['last-run-upid'] || t.worker_id === `${v.store}:${v.id}`);
          if (mine) assigned.add(t.upid);
          return mine;
        },
        runFromStatus(inst, 'verify', v['last-run-upid'], v['last-run-state'], v['last-run-endtime'], undefined, key),
      );
    }

    for (const s of inst.sync ?? []) {
      const key = `pbs:${inst.id}:sync:${s.id}`;
      const details: Job['details'] = [{ label: 'Richtung', value: s['sync-direction'] === 'push' ? 'Push' : 'Pull' }];
      if (s.remote) details.push({ label: 'Remote', value: s.remote });
      details.push({ label: 'Gelöschte entfernen', value: s['remove-vanished'] ? 'ja' : 'nein' });
      if (s['verified-only']) details.push({ label: 'Nur verifizierte', value: 'ja' });
      if (s['encrypted-only']) details.push({ label: 'Nur verschlüsselte', value: 'ja' });
      if (s['group-filter']?.length) details.push({ label: 'Filter', value: s['group-filter'].join(', ') });
      if (s['transfer-last'] !== undefined) details.push({ label: 'Nur die letzten', value: String(s['transfer-last']) });
      if (s.comment) details.push({ label: 'Kommentar', value: s.comment });
      const job: Omit<Job, 'lastRun' | 'current'> = {
        key,
        kind: 'sync',
        source: 'pbs',
        instance: inst.id,
        id: s.id,
        label: s.id,
        target: syncTarget(inst, s),
        enabled: !s.disable && !!s.schedule,
        details,
        ...(s.schedule ? { schedule: s.schedule } : {}),
        ...pbsNextRun(s.schedule, s['next-run'], opts),
      };
      add(
        job,
        (t) => {
          const mine = t.worker_type === 'syncjob' && (t.upid === s['last-run-upid'] || (t.worker_id ?? '').split(':').at(-1) === s.id);
          if (mine) assigned.add(t.upid);
          return mine;
        },
        runFromStatus(inst, 'sync', s['last-run-upid'], s['last-run-state'], s['last-run-endtime'], undefined, key),
      );
    }

    // History: job tasks carry their key, manual ones (prune, verify, …) none.
    for (const t of pbsTasks) {
      const jobKey = assigned.has(t.upid) ? findKey(jobRunsByKey, t.upid) : undefined;
      const r = pbsTaskRun(inst, t, jobKey);
      if (r) tasks.push(r);
    }
  }

  tasks.sort((a, b) => b.start - a.start);
  const running = tasks.filter((t) => t.state === 'running');

  // ---- Snapshots ----------------------------------------------------------
  const snapshots: Snapshot[] = [];
  const sources = syncSources(pbsList);
  for (const inst of pbsList) {
    for (const [store, sets] of inst.snapshots) {
      for (const set of sets) {
        const location: Location = { pbs: inst.id, datastore: store, ns: set.ns };
        for (const s of set.snapshots) {
          const snap: Snapshot = {
            type: s['backup-type'],
            id: s['backup-id'],
            time: s['backup-time'],
            location,
            verify: s.verification?.state ?? 'none',
            protected: !!s.protected,
            encrypted: (s.files ?? []).some((f) => f['crypt-mode'] === 'encrypt'),
            copies: [],
            syncedBy: sources
              .filter(
                (src) =>
                  src.source.pbs === inst.id &&
                  src.source.datastore === store &&
                  nsCovers(src.source.ns, set.ns) &&
                  groupFilterMatches(src.filters, s['backup-type'], s['backup-id']),
              )
              .map((src) => src.label),
          };
          if (s.size !== undefined) snap.size = s.size;
          if (s.verification?.upid) snap.verifyUpid = s.verification.upid;
          if (s.comment) snap.comment = s.comment;
          if (s.owner) snap.owner = s.owner;
          snapshots.push(snap);
        }
      }
    }
  }
  const byIdentity = new Map<string, Location[]>();
  for (const s of snapshots) {
    const k = `${s.type}/${s.id}/${s.time}`;
    byIdentity.set(k, [...(byIdentity.get(k) ?? []), s.location]);
  }
  for (const s of snapshots) {
    s.copies = byIdentity.get(`${s.type}/${s.id}/${s.time}`)!.filter((l) => locKey(l) !== locKey(s.location));
  }
  const snapshotsByGroup = new Map<string, Snapshot[]>();
  for (const s of snapshots) {
    const k = groupKey(s.type, s.id);
    snapshotsByGroup.set(k, [...(snapshotsByGroup.get(k) ?? []), s]);
  }
  for (const list of snapshotsByGroup.values()) list.sort((a, b) => b.time - a.time || locKey(a.location).localeCompare(locKey(b.location)));

  // ---- Guests -------------------------------------------------------------
  const guests: Guest[] = [];
  const knownIds = new Set<string>();
  // Without every snapshot list we cannot claim "no backup" or "stale".
  const snapshotsComplete = pbsList.every((p) => p.datastores !== undefined && p.datastores.every((d) => p.snapshots.has(d.store)));
  for (const inst of pveList) {
    for (const g of inst.guests ?? []) {
      const type = backupTypeOf(g.type);
      knownIds.add(groupKey(type, g.vmid));
      const myJobs = jobs.filter(
        (j) => j.source === 'pve' && j.instance === inst.id && j.enabled && (jobGuestIds.get(j.key) ?? []).includes(g.vmid),
      );
      const snaps = snapshotsByGroup.get(groupKey(type, g.vmid)) ?? [];
      const latest = snaps[0];
      const staleHours = opts.staleOverrides.get(g.vmid) ?? opts.staleHours;
      const issues: string[] = [];
      let health: GuestHealth;
      // Jobs that only write to storages without PBS (e.g. vzdump to NFS):
      // there are no snapshots to see, so the last successful run counts.
      const external = myJobs.length > 0 && myJobs.every((j) => jobTargetsPbs.get(j.key) === false);
      let externalLatest: number | undefined;
      if (external) externalLatest = lastExternalBackup(g.vmid, g.node, new Set(myJobs.map((j) => j.key)), tasks);
      if (myJobs.length === 0) {
        health = 'unscheduled';
        if (snaps.length) issues.push('In keinem aktiven Backup-Job, vorhandene Snapshots werden nicht mehr fortgeschrieben');
      } else if (external) {
        const stale = externalLatest !== undefined && staleHours > 0 && opts.now - externalLatest > staleHours * 3600;
        if (externalLatest !== undefined && !stale) {
          health = 'ok';
        } else if (historyPending(inst, g.vmid, externalLatest)) {
          health = 'unknown';
          issues.push('Task-Logs werden noch gelesen (Ziel ohne PBS)');
        } else if (stale) {
          health = 'stale';
        } else {
          health = 'none';
          issues.push('Kein erfolgreicher Lauf in der Historie (Ziel ohne PBS)');
        }
      } else if (!latest) {
        health = 'none';
      } else if (staleHours > 0 && opts.now - latest.time > staleHours * 3600) {
        health = 'stale';
      } else {
        health = 'ok';
      }
      if (!external && !snapshotsComplete && (health === 'none' || health === 'stale')) {
        health = 'unknown';
        issues.push('Snapshot-Daten unvollständig, ein PBS ist nicht erreichbar');
      }
      if (latest?.verify === 'failed') issues.push('Verify des letzten Snapshots fehlgeschlagen');
      for (const j of myJobs) {
        const result = j.lastRun?.tasks.flatMap((t) => t.guests ?? []).find((r) => r.vmid === g.vmid);
        if (result?.state === 'error') issues.push(`Letzter Lauf von „${j.label}“ fehlgeschlagen${result.message ? `: ${result.message}` : ''}`);
        else if (result?.state === 'warning') issues.push(`Letzter Lauf von „${j.label}“ mit Warnung${result.message ? `: ${result.message}` : ''}`);
      }
      const locations = [...new Map(snaps.map((s) => [locKey(s.location), s.location])).values()];
      const guest: Guest = {
        instance: inst.id,
        vmid: g.vmid,
        name: g.name ?? `${g.type} ${g.vmid}`,
        type: g.type,
        node: g.node,
        status: g.status,
        template: !!g.template,
        jobs: myJobs.map((j) => j.key),
        snapshotCount: snaps.length,
        locations,
        health,
        staleHours,
        issues,
      };
      if (latest) guest.latest = latest.time;
      if (external) {
        guest.externalStorages = [...new Set(myJobs.map((j) => jobStorage.get(j.key)).filter((x): x is string => !!x))];
        if (externalLatest !== undefined && (guest.latest === undefined || externalLatest > guest.latest)) guest.latest = externalLatest;
      }
      guests.push(guest);
    }
  }
  guests.sort((a, b) => a.vmid - b.vmid);

  // ---- Orphans (only if every PVE instance delivered its guest list) -------
  const orphans: OrphanGroup[] = [];
  const guestListsComplete = pveList.length > 0 && pveList.every((p) => p.guests !== undefined);
  if (guestListsComplete) {
    for (const [k, snaps] of snapshotsByGroup) {
      const first = snaps[0]!;
      if (first.type === 'host' || knownIds.has(k)) continue;
      const perLoc = new Map<string, { location: Location; count: number; last: number }>();
      for (const s of snaps) {
        const e = perLoc.get(locKey(s.location)) ?? { location: s.location, count: 0, last: 0 };
        e.count++;
        e.last = Math.max(e.last, s.time);
        perLoc.set(locKey(s.location), e);
      }
      orphans.push({
        type: first.type,
        id: first.id,
        locations: [...perLoc.values()],
        last: Math.max(...snaps.map((s) => s.time)),
        count: snaps.length,
      });
    }
    orphans.sort((a, b) => Number(a.id) - Number(b.id) || a.type.localeCompare(b.type));
  }

  // ---- Datastores ---------------------------------------------------------
  const datastores: DatastoreInfo[] = [];
  for (const inst of pbsList) {
    for (const ds of inst.datastores ?? []) {
      const u = inst.usage?.find((x) => x.store === ds.store);
      const info: DatastoreInfo = { pbs: inst.id, store: ds.store, namespaces: inst.namespaces.get(ds.store) ?? [''] };
      if (ds.comment) info.comment = ds.comment;
      if (u?.total !== undefined) info.total = u.total;
      if (u?.used !== undefined) info.used = u.used;
      if (u?.avail !== undefined) info.avail = u.avail;
      const full = u?.['estimated-full-date'];
      if (full !== undefined && full > opts.now) info.estimatedFull = full;
      datastores.push(info);
    }
  }

  jobs.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.label.localeCompare(b.label, 'de'));
  return { jobs, tasks, running, guests, snapshotsByGroup, orphans, datastores };
}

const KIND_ORDER: Job['kind'][] = ['backup', 'sync', 'verify', 'prune', 'gc'];

function findKey(runs: Map<string, JobRun[]>, upid: string): string | undefined {
  for (const [key, list] of runs) if (list.some((r) => r.tasks.some((t) => t.upid === upid))) return key;
  return undefined;
}

function bytes(n: number): string {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toLocaleString('de-DE', { maximumFractionDigits: i === 0 ? 0 : 1 })} ${units[i]}`;
}

/** Job state for counters: running beats the last result. */
export function jobState(job: Job): RunState {
  if (job.current) return 'running';
  return job.lastRun ? worstFinished([job.lastRun.state]) : 'unknown';
}
