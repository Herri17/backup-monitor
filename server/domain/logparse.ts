// Task log parsing: progress of running tasks and per-guest results of vzdump.

import type { GuestResult, Progress, RunState } from '../../shared/types.ts';

export interface VzdumpCommand {
  storage?: string;
  all: boolean;
  exclude: number[];
  vmids: number[];
  pool?: string;
  node?: string;
}

export interface VzdumpSummary {
  command?: VzdumpCommand;
  guests: GuestResult[];
  /** Guest currently being backed up (running tasks only). */
  current?: { vmid: number; percent?: number };
  /** Guests skipped because they live on another node. */
  external: number[];
  finished: boolean;
}

/** Split a shell-like command line, honouring single and double quotes. */
function shellSplit(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: string | undefined;
  let has = false;
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = undefined;
      else cur += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      has = true;
    } else if (/\s/.test(ch)) {
      if (has || cur) out.push(cur);
      cur = '';
      has = false;
    } else {
      cur += ch;
    }
  }
  if (has || cur) out.push(cur);
  return out;
}

const idList = (v: string | undefined) =>
  (v ?? '')
    .split(/[,\s]+/)
    .filter(Boolean)
    .map(Number)
    .filter((n) => Number.isInteger(n));

export function parseVzdumpCommand(line: string): VzdumpCommand | undefined {
  const marker = 'starting new backup job: vzdump';
  const idx = line.indexOf(marker);
  if (idx < 0) return undefined;
  const args = shellSplit(line.slice(idx + marker.length));
  const cmd: VzdumpCommand = { all: false, exclude: [], vmids: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (!a.startsWith('--')) {
      if (/^\d+$/.test(a)) cmd.vmids.push(Number(a));
      continue;
    }
    const [flag, inline] = a.slice(2).split('=', 2) as [string, string | undefined];
    const value = inline ?? args[i + 1];
    const consume = () => {
      if (inline === undefined) i++;
    };
    switch (flag) {
      case 'storage':
        cmd.storage = value;
        consume();
        break;
      case 'all':
        cmd.all = value === '1' || value === 'true';
        consume();
        break;
      case 'exclude':
        cmd.exclude = idList(value);
        consume();
        break;
      case 'pool':
        cmd.pool = value;
        consume();
        break;
      case 'node':
        cmd.node = value;
        consume();
        break;
      default:
        // flags with a value; boolean flags without value do not exist in vzdump job lines
        if (inline === undefined && value !== undefined && !value.startsWith('--')) i++;
    }
  }
  return cmd;
}

function parseDuration(hms: string): number | undefined {
  const m = /^(\d+):(\d{2}):(\d{2})$/.exec(hms);
  if (!m) return undefined;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

export function parseVzdumpLog(lines: string[]): VzdumpSummary {
  const summary: VzdumpSummary = { guests: [], external: [], finished: false };
  const byId = new Map<number, GuestResult>();
  let current: number | undefined;
  let percent: number | undefined;

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!summary.command) {
      const cmd = parseVzdumpCommand(line);
      if (cmd) {
        summary.command = cmd;
        continue;
      }
    }
    let m = /skip external VMs: ([\d,\s]+)/.exec(line);
    if (m) {
      summary.external = idList(m[1]);
      continue;
    }
    m = /^INFO: Starting Backup of VM (\d+)/.exec(line);
    if (m) {
      current = Number(m[1]);
      percent = undefined;
      const g: GuestResult = { vmid: current, state: 'running' };
      byId.set(current, g);
      continue;
    }
    m = /^INFO: Finished Backup of VM (\d+) \(([\d:]+)\)/.exec(line);
    if (m) {
      const vmid = Number(m[1]);
      const g = byId.get(vmid) ?? { vmid, state: 'running' as RunState };
      g.state = g.message ? 'warning' : 'ok';
      const d = parseDuration(m[2]!);
      if (d !== undefined) g.duration = d;
      byId.set(vmid, g);
      if (current === vmid) current = undefined;
      continue;
    }
    m = /^ERROR: Backup of VM (\d+) failed - (.*)$/.exec(line);
    if (m) {
      const vmid = Number(m[1]);
      byId.set(vmid, { ...(byId.get(vmid) ?? {}), vmid, state: 'error', message: m[2]! });
      if (current === vmid) current = undefined;
      continue;
    }
    m = /^WARN: (.*)$/.exec(line);
    if (m && current !== undefined) {
      const g = byId.get(current);
      if (g && !g.message) g.message = m[1]!;
      continue;
    }
    m = /^INFO:\s+(\d{1,3})% \(/.exec(line);
    if (m && current !== undefined) {
      percent = Number(m[1]);
      continue;
    }
    if (/^INFO: Backup job finished/.test(line) || line === 'TASK OK' || line.startsWith('TASK ERROR')) {
      summary.finished = true;
    }
  }
  summary.guests = [...byId.values()];
  if (current !== undefined) summary.current = percent === undefined ? { vmid: current } : { vmid: current, percent };
  return summary;
}

/** Progress of a running vzdump task. `expected` = guests this node has to back up. */
export function vzdumpProgress(summary: VzdumpSummary, expected: number | undefined): Progress | undefined {
  const done = summary.guests.filter((g) => g.state !== 'running').length;
  const total = Math.max(expected ?? 0, summary.guests.length, done);
  if (total === 0) return undefined;
  const partial = summary.current?.percent !== undefined ? summary.current.percent / 100 : 0;
  const fraction = Math.min(1, (done + (summary.current ? partial : 0)) / total);
  const position = Math.min(total, done + (summary.current ? 1 : 0));
  let label = `Gast ${position} von ${total}`;
  if (summary.current) {
    label += `: ${summary.current.vmid}`;
    if (summary.current.percent !== undefined) label += ` (${summary.current.percent} %)`;
  }
  return { fraction, label };
}

const fmtPercent = (p: number) => `${Math.round(p)} %`;

/** Progress of a running PBS task from its log tail. */
export function pbsProgress(type: string, lines: string[]): Progress | undefined {
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (type === 'garbage_collection') {
      let m = /processed (\d+)% \(/.exec(line);
      if (m) {
        const p = Number(m[1]);
        return { fraction: 0.5 + p / 200, label: `Phase 2 von 2: Aufräumen, ${fmtPercent(p)}` };
      }
      m = /marked (\d+)% \(/.exec(line);
      if (m) {
        const p = Number(m[1]);
        return { fraction: p / 200, label: `Phase 1 von 2: Markieren, ${fmtPercent(p)}` };
      }
      if (/Start GC phase2/.test(line)) return { fraction: 0.5, label: 'Phase 2 von 2: Aufräumen' };
      if (/Start GC phase1/.test(line)) return { fraction: 0, label: 'Phase 1 von 2: Markieren' };
      continue;
    }
    const m = /percentage done: ([\d.]+)%(?: \((\d+)\/(\d+) groups)?/.exec(line);
    if (m) {
      const p = Number(m[1]);
      const label = m[2] !== undefined ? `${fmtPercent(p)}, ${m[2]} von ${m[3]} Gruppen` : fmtPercent(p);
      return { fraction: Math.min(1, p / 100), label };
    }
  }
  return undefined;
}
