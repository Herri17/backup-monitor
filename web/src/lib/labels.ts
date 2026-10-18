import type { GuestHealth, JobKind, Location, RunState, SourceState } from '../../../shared/types.ts';

export const KIND_LABEL: Record<JobKind, string> = {
  backup: 'Backup',
  gc: 'Garbage Collection',
  prune: 'Prune',
  verify: 'Verify',
  sync: 'Sync',
};

export const KIND_SECTION: Record<JobKind, string> = {
  backup: 'Backup-Jobs',
  sync: 'Sync-Jobs',
  verify: 'Verify-Jobs',
  prune: 'Prune-Jobs',
  gc: 'Garbage Collection',
};

export const KIND_ORDER: JobKind[] = ['backup', 'sync', 'verify', 'prune', 'gc'];

export const STATE_LABEL: Record<RunState, string> = {
  running: 'Läuft',
  ok: 'Erfolgreich',
  warning: 'Warnung',
  error: 'Fehler',
  unknown: 'Unbekannt',
};

export const HEALTH_LABEL: Record<GuestHealth, string> = {
  ok: 'Gesichert',
  stale: 'Veraltet',
  none: 'Kein Backup',
  unscheduled: 'Nicht eingeplant',
  unknown: 'Unbekannt',
};

/** Guest health → visual state. "Nicht eingeplant" is a deliberate choice, so neutral. */
export const HEALTH_STATE: Record<GuestHealth, RunState> = {
  ok: 'ok',
  stale: 'warning',
  none: 'error',
  unscheduled: 'unknown',
  unknown: 'unknown',
};

export const SOURCE_LABEL: Record<SourceState, string> = {
  ok: 'erreichbar',
  stale: 'gestört',
  down: 'nicht erreichbar',
  pending: 'wird geladen',
};

export function locationLabel(l: Location, pbsLabels: Map<string, string>, withPbs: boolean): string {
  const base = l.ns ? `${l.datastore}/${l.ns}` : l.datastore;
  return withPbs ? `${pbsLabels.get(l.pbs) ?? l.pbs} → ${base}` : base;
}
