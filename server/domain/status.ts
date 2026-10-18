import type { JobKind, RunState } from '../../shared/types.ts';

/** Map a PVE/PBS task status string to our state. */
export function taskState(status: string | undefined, end: number | undefined): RunState {
  if (end === undefined || status === undefined || status === 'running') return 'running';
  if (status === 'OK') return 'ok';
  if (/^WARNINGS?\b/i.test(status)) return 'warning';
  if (status.toLowerCase() === 'unknown') return 'unknown';
  return 'error';
}

const SEVERITY: Record<RunState, number> = { ok: 0, unknown: 1, warning: 2, error: 3, running: 4 };

/** Combined state of several tasks: running wins, then the worst result. */
export function worstState(states: RunState[]): RunState {
  if (states.length === 0) return 'unknown';
  return states.reduce((a, b) => (SEVERITY[b] > SEVERITY[a] ? b : a));
}

/** Like worstState, but ignores running tasks (for "last finished result"). */
export function worstFinished(states: RunState[]): RunState {
  return worstState(states.filter((s) => s !== 'running'));
}

/** Worker type → job kind. Undefined means: not shown in the monitor. */
export function kindOfWorker(source: 'pve' | 'pbs', type: string): JobKind | undefined {
  if (source === 'pve') return type === 'vzdump' ? 'backup' : undefined;
  switch (type) {
    case 'garbage_collection':
      return 'gc';
    case 'prunejob':
    case 'prune':
      return 'prune';
    case 'verificationjob':
    case 'verify':
    case 'verify_group':
    case 'verify_snapshot':
      return 'verify';
    case 'syncjob':
    case 'sync':
      return 'sync';
    default:
      return undefined;
  }
}
