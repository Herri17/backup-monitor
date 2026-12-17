// Prometheus metrics (text format 0.0.4) and the compact summary for dashboards.
// Both are built from the cached view model, so a scrape does not hit PVE/PBS.

import type { GuestHealth, RunState, SourceStatus, SummaryResponse } from '../shared/types.ts';
import { jobState } from './domain/aggregate.ts';
import type { Service } from './service.ts';

const HEALTH: GuestHealth[] = ['ok', 'stale', 'none', 'unscheduled', 'unknown'];
const STATES: RunState[] = ['running', 'ok', 'warning', 'error', 'unknown'];
const SOURCE_STATES: SourceStatus['state'][] = ['ok', 'stale', 'down', 'pending'];

const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');

class Writer {
  private readonly out: string[] = [];
  private readonly seen = new Set<string>();

  metric(name: string, help: string, type: 'gauge' | 'counter' = 'gauge'): (labels: Record<string, string | number>, value: number | undefined) => void {
    const full = `backup_monitor_${name}`;
    if (!this.seen.has(full)) {
      this.seen.add(full);
      this.out.push(`# HELP ${full} ${help}`, `# TYPE ${full} ${type}`);
    }
    return (labels, value) => {
      if (value === undefined || !Number.isFinite(value)) return;
      const l = Object.entries(labels)
        .map(([k, v]) => `${k}="${esc(String(v))}"`)
        .join(',');
      this.out.push(`${full}${l ? `{${l}}` : ''} ${value}`);
    };
  }

  text(): string {
    return this.out.join('\n') + '\n';
  }
}

export function metrics(service: Service): string {
  const m = service.model();
  const status = service.status(undefined);
  const w = new Writer();

  w.metric('up', '1 while the monitor runs')({}, 1);
  w.metric('model_generated_timestamp_seconds', 'When the data below was aggregated')({}, m.generatedAt);

  const srcUp = w.metric('source_up', '1 if PVE/PBS answers completely (state ok)');
  const srcState = w.metric('source_state', 'State of the source, one series per state (1 = current)');
  const srcLastOk = w.metric('source_last_ok_timestamp_seconds', 'Last successful update from the source');
  for (const s of status.sources) {
    const l = { source: s.source, instance: s.instance, label: s.label };
    srcUp(l, s.state === 'ok' ? 1 : 0);
    for (const st of SOURCE_STATES) srcState({ ...l, state: st }, s.state === st ? 1 : 0);
    srcLastOk(l, s.lastOk);
  }

  const gLast = w.metric('guest_last_backup_timestamp_seconds', 'Newest snapshot of the guest');
  const gCount = w.metric('guest_snapshots', 'Number of snapshots of the guest across all datastores');
  const gHealth = w.metric('guest_health', 'Backup health of the guest, one series per state (1 = current)');
  const gThreshold = w.metric('guest_stale_threshold_hours', 'Hours after which the guest counts as stale (0 = never)');
  for (const g of m.guests) {
    if (g.template) continue;
    const l = { instance: g.instance, vmid: g.vmid, name: g.name, type: g.type === 'qemu' ? 'vm' : 'ct' };
    gLast(l, g.latest);
    gCount(l, g.snapshotCount);
    gThreshold(l, g.staleHours);
    for (const h of HEALTH) gHealth({ ...l, health: h }, g.health === h ? 1 : 0);
  }
  const guests = w.metric('guests', 'Guests per backup health');
  for (const h of HEALTH) guests({ health: h }, status.counts.guests[h]);

  const jState = w.metric('job_state', 'State of the job (last run or running), one series per state (1 = current)');
  const jLast = w.metric('job_last_run_timestamp_seconds', 'Start of the last finished run');
  const jEnd = w.metric('job_last_run_end_timestamp_seconds', 'End of the last finished run');
  const jDur = w.metric('job_last_run_duration_seconds', 'Duration of the last finished run');
  const jOk = w.metric('job_last_run_success', '1 if the last finished run ended without error or warning');
  const jNext = w.metric('job_next_run_timestamp_seconds', 'Next scheduled run');
  const jEnabled = w.metric('job_enabled', '1 if the job is enabled');
  for (const j of m.jobs) {
    const l = { key: j.key, kind: j.kind, source: j.source, instance: j.instance, job: j.id, label: j.label, target: j.target };
    const state = jobState(j);
    for (const st of STATES) jState({ ...l, state: st }, state === st ? 1 : 0);
    jEnabled(l, j.enabled ? 1 : 0);
    if (j.lastRun) {
      jLast(l, j.lastRun.start);
      jEnd(l, j.lastRun.end);
      if (j.lastRun.end !== undefined) jDur(l, j.lastRun.end - j.lastRun.start);
      jOk(l, j.lastRun.state === 'ok' ? 1 : 0);
    }
    jNext(l, j.nextRun);
  }
  const jobs = w.metric('jobs', 'Enabled jobs per state');
  for (const st of STATES) jobs({ state: st }, status.counts.jobs[st]);

  const dsTotal = w.metric('datastore_total_bytes', 'Size of the datastore');
  const dsUsed = w.metric('datastore_used_bytes', 'Used space of the datastore');
  const dsAvail = w.metric('datastore_avail_bytes', 'Free space of the datastore');
  const dsFull = w.metric('datastore_estimated_full_timestamp_seconds', 'Estimate by PBS when the datastore is full');
  for (const d of m.datastores) {
    const l = { pbs: d.pbs, store: d.store };
    dsTotal(l, d.total);
    dsUsed(l, d.used);
    dsAvail(l, d.avail);
    dsFull(l, d.estimatedFull);
  }

  w.metric('tasks_running', 'Tasks running right now')({}, m.running.length);
  w.metric('orphan_groups', 'Backup groups without a guest in PVE')({}, m.orphans.length);
  return w.text();
}

const KIND_LABEL: Record<string, string> = { backup: 'Backup', gc: 'Garbage Collection', prune: 'Prune', verify: 'Verify', sync: 'Sync' };

/** Traffic light plus counts and readable problems, e.g. for Homepage, Homarr or a Home Assistant REST sensor. */
export function summary(service: Service): SummaryResponse {
  const m = service.model();
  const status = service.status(undefined);
  const problems: SummaryResponse['problems'] = [];
  let level: 0 | 1 | 2 = 0;
  const raise = (l: 1 | 2) => (level = Math.max(level, l) as 0 | 1 | 2);

  for (const s of status.sources) {
    if (s.state === 'down') {
      raise(2);
      problems.push({ type: 'source', severity: 'error', text: `${s.label} nicht erreichbar${s.error ? `: ${s.error}` : ''}` });
    } else if (s.state === 'stale') {
      raise(1);
      problems.push({ type: 'source', severity: 'warning', text: `${s.label}: ${s.failing?.join(', ') || 'Teile'} nicht aktuell` });
    }
  }
  for (const j of m.jobs) {
    if (!j.enabled && !j.current) continue;
    const st = j.current ? 'running' : j.lastRun?.state;
    if (st === 'error') {
      raise(2);
      problems.push({ type: 'job', severity: 'error', text: `${KIND_LABEL[j.kind] ?? j.kind} „${j.label}“ fehlgeschlagen: ${j.lastRun?.statusText ?? ''}`.trim() });
    } else if (st === 'warning') {
      raise(1);
      problems.push({ type: 'job', severity: 'warning', text: `${KIND_LABEL[j.kind] ?? j.kind} „${j.label}“ mit Warnungen: ${j.lastRun?.statusText ?? ''}`.trim() });
    }
  }
  for (const g of m.guests) {
    if (g.health === 'stale' || g.health === 'none') {
      raise(2);
      problems.push({
        type: 'guest',
        severity: 'error',
        text: g.health === 'none' ? `${g.vmid} ${g.name}: kein Backup vorhanden` : `${g.vmid} ${g.name}: Backup älter als ${g.staleHours} h`,
      });
    }
  }
  const latest = m.guests.reduce<number | undefined>((a, g) => (g.latest !== undefined && (a === undefined || g.latest > a) ? g.latest : a), undefined);
  return {
    status: (['ok', 'warning', 'error'] as const)[level],
    generatedAt: m.generatedAt,
    sources: {
      total: status.sources.length,
      ok: status.sources.filter((s) => s.state === 'ok').length,
      down: status.sources.filter((s) => s.state === 'down').length,
    },
    guests: { total: m.guests.filter((g) => !g.template).length, ...status.counts.guests },
    jobs: { total: Object.values(status.counts.jobs).reduce((a, b) => a + b, 0), ...status.counts.jobs },
    running: m.running.length,
    orphans: m.orphans.length,
    ...(latest !== undefined ? { lastBackup: latest } : {}),
    problems,
  };
}
