// Watches the view model and sends notifications:
//   failed   a finished task with error (or warning) → once per task; "wieder
//            erfolgreich" when the next run of the same job is ok
//   stale    guest without a fresh backup (stale / none) → once; "wieder aktuell"
//   source   PVE/PBS down → once; "wieder erreichbar"
//   summary  once a day at the set time (display time zone)
// What was sent and which problems are open is kept in DATA_DIR/notify-state.json,
// so a restart neither repeats nor forgets messages. Tasks that ended before the
// first start of the notifier are never reported.

import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChannelStatus, NotifyEvent, TemplateKey } from '../../shared/notify.ts';
import type { Guest, Job, SourceStatus, TaskRun } from '../../shared/types.ts';
import type { Config } from '../config.ts';
import { log } from '../log.ts';
import { summary } from '../metrics.ts';
import type { Service } from '../service.ts';
import type { SettingsStore } from '../settings.ts';
import { decryptChannel, loadNotify, template, type Channel, type StoredNotify } from './config.ts';
import { deliver, render, type Message, type Rendered } from './deliver.ts';

interface State {
  /** Start of notifications; older tasks are ignored. */
  since: number;
  /** UPIDs already reported (failed or resolved). */
  sent: string[];
  /** jobKey → failed task (start, UPID). */
  failed: Record<string, { start: number; upid: string }>;
  /** "instance/vmid" → since. */
  stale: Record<string, number>;
  /** "pve:id" → since. */
  down: Record<string, number>;
  /** Last summary, "YYYY-MM-DD" in the display time zone. */
  summary?: string;
}

type Pending = { event: NotifyEvent; key: TemplateKey; msg: Message; task?: TaskRun }[];

const KIND: Record<string, string> = { backup: 'Backup', gc: 'Garbage Collection', prune: 'Prune', verify: 'Verify', sync: 'Sync' };
const TICK_MS = 30_000;
const MAX_PER_TICK = 10;
const RETRIES = [5_000, 30_000];

export interface NotifierDeps {
  store: SettingsStore;
  dataDir: string;
  service: () => Service;
  config: () => Config;
  now?: () => number;
}

export class Notifier {
  private readonly deps: NotifierDeps;
  private readonly now: () => number;
  private readonly file: string;
  private state: State | undefined;
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  readonly status = new Map<string, ChannelStatus>();

  constructor(deps: NotifierDeps) {
    this.deps = deps;
    this.now = deps.now ?? (() => Math.floor(Date.now() / 1000));
    this.file = join(deps.dataDir, 'notify-state.json');
  }

  start(): void {
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  // ---- formatting ----

  private fmt(t: number | undefined, withDate = true): string {
    if (t === undefined) return '';
    return new Intl.DateTimeFormat('de-DE', {
      timeZone: this.deps.config().displayTimeZone,
      ...(withDate ? { dateStyle: 'medium' } : {}),
      timeStyle: 'short',
    }).format(new Date(t * 1000));
  }

  private age(t: number): string {
    const h = Math.floor((this.now() - t) / 3600);
    return h < 48 ? `vor ${h} h` : `vor ${Math.floor(h / 24)} Tagen`;
  }

  private dur(s: number | undefined): string {
    if (s === undefined) return '';
    if (s < 60) return `${s} s`;
    if (s < 3600) return `${Math.round(s / 60)} min`;
    return `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;
  }

  private common(): Record<string, string> {
    return { time: this.fmt(this.now()), link: this.deps.config().auth.publicUrl ?? '' };
  }

  private localDay(): { date: string; minutes: number } {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: this.deps.config().displayTimeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(this.now() * 1000));
    const p = (t: string) => parts.find((x) => x.type === t)?.value ?? '00';
    return { date: `${p('year')}-${p('month')}-${p('day')}`, minutes: Number(p('hour')) * 60 + Number(p('minute')) };
  }

  // ---- state ----

  private load(): State {
    if (this.state) return this.state;
    try {
      const s = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<State>;
      if (typeof s.since === 'number') {
        this.state = { since: s.since, sent: s.sent ?? [], failed: s.failed ?? {}, stale: s.stale ?? {}, down: s.down ?? {}, ...(s.summary ? { summary: s.summary } : {}) };
        return this.state;
      }
    } catch {
      /* first start */
    }
    this.state = { since: this.now(), sent: [], failed: {}, stale: {}, down: {} };
    return this.state;
  }

  private save(): void {
    if (!this.state) return;
    try {
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.state) + '\n', { mode: 0o600 });
      renameSync(tmp, this.file);
    } catch {
      /* DATA_DIR read-only: state only in memory */
    }
  }

  // ---- detection ----

  /** One round; public for tests. Returns the messages that were queued. */
  async tick(): Promise<{ event: NotifyEvent; key: TemplateKey; title: string }[]> {
    if (this.busy) return [];
    this.busy = true;
    try {
      const service = this.deps.service();
      const status = service.status(undefined);
      // wait for the first complete round of the collector
      if (status.sources.length === 0 || status.sources.some((s) => s.state === 'pending')) return [];
      const m = service.model();
      const st = this.load();
      const cfg = loadNotify(this.deps.store);
      const out: Pending = [];

      this.detectFailed(m.tasks, m.jobs, m.guests, cfg, st, out);
      this.detectStale(m.guests, cfg, st, out);
      this.detectDown(status.sources, cfg, st, out);
      this.detectSummary(service, cfg, st, out);
      this.save();

      const channels = cfg.channels.filter((c) => c.enabled).map((c) => decryptChannel(this.deps.store, c));
      let sentCount = 0;
      for (const o of out) {
        const targets = channels.filter((c) => c.events.includes(o.event));
        if (!targets.length) continue;
        if (++sentCount > MAX_PER_TICK) continue;
        void this.dispatch(targets, cfg, o.key, o.msg, o.task);
      }
      if (sentCount > MAX_PER_TICK) {
        log.warn(`Benachrichtigungen: ${sentCount - MAX_PER_TICK} weitere Meldungen in dieser Runde nicht gesendet (Begrenzung)`);
      }
      return out.map((o) => ({ event: o.event, key: o.key, title: render(template(cfg, o.key), o.msg).title }));
    } catch (e) {
      log.error('Benachrichtigungen: Prüfung fehlgeschlagen', { error: e instanceof Error ? e.message : String(e) });
      return [];
    } finally {
      this.busy = false;
    }
  }

  private jobVars(t: TaskRun, jobs: Job[], guests: Guest[]): Record<string, string> {
    const job = t.jobKey ? jobs.find((j) => j.key === t.jobKey) : undefined;
    const name = (vmid: number) => guests.find((g) => g.vmid === vmid && (t.source !== 'pve' || g.instance === t.instance))?.name;
    const bad = (t.guests ?? []).filter((g) => g.state === 'error' || g.state === 'warning');
    return {
      ...this.common(),
      job: job?.label ?? (t.workerId || t.type),
      kind: KIND[t.kind] ?? t.kind,
      result: t.state === 'error' ? 'fehlgeschlagen' : t.state === 'warning' ? 'mit Warnungen' : 'erfolgreich',
      status: t.statusText,
      guests: bad.map((g) => [g.vmid, name(g.vmid)].filter(Boolean).join(' ') + (g.message ? ` (${g.message})` : '')).join(', '),
      instance: t.instance,
      node: t.node,
      start: this.fmt(t.start),
      duration: this.dur(t.end !== undefined ? t.end - t.start : undefined),
      target: job?.target ?? '',
      upid: t.upid,
    };
  }

  private detectFailed(tasks: TaskRun[], jobs: Job[], guests: Guest[], cfg: StoredNotify, st: State, out: Pending): void {
    const sent = new Set(st.sent);
    const known = new Set(tasks.map((t) => t.upid));
    // oldest first, so a failure and its recovery come in order
    const finished = tasks.filter((t) => t.end !== undefined && t.end >= st.since && !sent.has(t.upid)).sort((a, b) => a.start - b.start);
    for (const t of finished) {
      const key = t.jobKey ?? `task:${t.type}:${t.workerId}`;
      const bad = t.state === 'error' || (t.state === 'warning' && cfg.warnings);
      if (bad && cfg.kinds.includes(t.kind)) {
        out.push({ event: 'failed', key: 'failed', msg: { event: 'failed', severity: t.state === 'error' ? 'error' : 'warning', vars: this.jobVars(t, jobs, guests) }, task: t });
        st.failed[key] = { start: t.start, upid: t.upid };
        sent.add(t.upid);
      } else if (t.state === 'ok' && st.failed[key] && t.start > st.failed[key].start) {
        if (cfg.resolved && cfg.kinds.includes(t.kind)) {
          const vars = { ...this.jobVars(t, jobs, guests), previous: this.fmt(st.failed[key].start) };
          out.push({ event: 'failed', key: 'failed_resolved', msg: { event: 'failed_resolved', severity: 'ok', vars } });
        }
        delete st.failed[key];
        sent.add(t.upid);
      } else if (t.state !== 'running') {
        sent.add(t.upid);
      }
    }
    // keep the list small: only UPIDs still in the history matter
    st.sent = [...sent].filter((u) => known.has(u));
  }

  private guestVars(g: Guest): Record<string, string> {
    return {
      ...this.common(),
      guest: `${g.vmid} ${g.name}`.trim(),
      vmid: String(g.vmid),
      name: g.name,
      last: g.latest !== undefined ? `${this.fmt(g.latest)} (${this.age(g.latest)})` : 'keins vorhanden',
      threshold: String(g.staleHours),
      instance: g.instance,
    };
  }

  private detectStale(guests: Guest[], cfg: StoredNotify, st: State, out: Pending): void {
    const seen = new Set<string>();
    for (const g of guests) {
      const key = `${g.instance}/${g.vmid}`;
      seen.add(key);
      if (g.template || g.health === 'unknown') continue;
      const bad = g.health === 'stale' || g.health === 'none';
      if (bad && st.stale[key] === undefined) {
        st.stale[key] = this.now();
        out.push({ event: 'stale', key: 'stale', msg: { event: 'stale', severity: 'error', vars: this.guestVars(g) } });
      } else if (!bad && st.stale[key] !== undefined) {
        delete st.stale[key];
        if (cfg.resolved && g.health === 'ok') out.push({ event: 'stale', key: 'stale_resolved', msg: { event: 'stale_resolved', severity: 'ok', vars: this.guestVars(g) } });
      }
    }
    for (const key of Object.keys(st.stale)) if (!seen.has(key)) delete st.stale[key];
  }

  private detectDown(sources: SourceStatus[], cfg: StoredNotify, st: State, out: Pending): void {
    const seen = new Set<string>();
    for (const s of sources) {
      const key = `${s.source}:${s.instance}`;
      seen.add(key);
      const vars = (since: number | undefined) => ({
        ...this.common(),
        source: s.label,
        type: s.source.toUpperCase(),
        error: s.error ?? '',
        since: since !== undefined ? this.fmt(since) : 'unbekannt',
      });
      if (s.state === 'down' && st.down[key] === undefined) {
        st.down[key] = s.lastOk ?? this.now();
        out.push({ event: 'source', key: 'source', msg: { event: 'source', severity: 'error', vars: vars(s.lastOk) } });
      } else if (s.state === 'ok' && st.down[key] !== undefined) {
        if (cfg.resolved) out.push({ event: 'source', key: 'source_resolved', msg: { event: 'source_resolved', severity: 'ok', vars: vars(st.down[key]) } });
        delete st.down[key];
      }
    }
    for (const key of Object.keys(st.down)) if (!seen.has(key)) delete st.down[key];
  }

  private detectSummary(service: Service, cfg: StoredNotify, st: State, out: Pending): void {
    const { date, minutes } = this.localDay();
    const [h, mi] = cfg.summaryTime.split(':').map(Number) as [number, number];
    if (minutes < h * 60 + mi) return;
    if (st.summary === undefined) {
      // first start after today's time: begin tomorrow instead of sending at once
      st.summary = date;
      return;
    }
    if (st.summary === date) return;
    st.summary = date;
    out.push({ event: 'summary', key: 'summary', msg: this.summaryMessage(service) });
  }

  summaryMessage(service: Service): Message {
    const s = summary(service);
    const [y, mo, d] = this.localDay().date.split('-');
    return {
      event: 'summary',
      severity: s.status === 'ok' ? 'ok' : s.status,
      vars: {
        ...this.common(),
        date: `${d}.${mo}.${y}`,
        status: { ok: 'alles in Ordnung', warning: 'Warnungen', error: 'Probleme' }[s.status],
        guests_ok: String(s.guests.ok),
        guests_stale: String(s.guests.stale + s.guests.none),
        jobs_ok: String(s.jobs.ok),
        jobs_warning: String(s.jobs.warning),
        jobs_error: String(s.jobs.error),
        sources_ok: String(s.sources.ok),
        sources_total: String(s.sources.total),
        problems: s.problems.map((p) => `• ${p.text}`).join('\n'),
      },
    };
  }

  // ---- sending ----

  private async logOf(task: TaskRun | undefined, lines: number): Promise<string | undefined> {
    if (!task) return undefined;
    try {
      const l = await this.deps.service().taskLog(task.source, task.instance, task.upid, lines);
      return l.lines.join('\n');
    } catch (e) {
      return `(Log nicht abrufbar: ${e instanceof Error ? e.message : String(e)})`;
    }
  }

  private async dispatch(channels: Channel[], cfg: StoredNotify, key: TemplateKey, msg: Message, task?: TaskRun): Promise<void> {
    const base = render(template(cfg, key), msg);
    const maxLines = Math.max(0, ...channels.filter((c) => c.includeLog).map((c) => c.logLines));
    const full = key === 'failed' && maxLines > 0 ? await this.logOf(task, maxLines) : undefined;
    await Promise.all(
      channels.map((ch) => {
        const r: Rendered = { ...base };
        if (full && ch.includeLog) r.log = full.split('\n').slice(-ch.logLines).join('\n');
        return this.send(ch, r, msg).catch(() => undefined); // logged and shown in the settings
      }),
    );
  }

  /** Sends with two retries; records the result for the settings page. */
  async send(ch: Channel, r: Rendered, msg: Message, retries = RETRIES): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        await deliver(ch, r, msg);
        this.status.set(ch.id, { ...this.status.get(ch.id), lastOk: this.now() });
        log.info('Benachrichtigung gesendet', { channel: ch.name, event: msg.event });
        return;
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        if (attempt >= retries.length) {
          this.status.set(ch.id, { ...this.status.get(ch.id), lastError: error, lastErrorAt: this.now() });
          log.error('Benachrichtigung fehlgeschlagen', { channel: ch.name, event: msg.event, error });
          throw e;
        }
        await new Promise((res) => setTimeout(res, retries[attempt]));
      }
    }
  }
}
