// Global reactive state: clock, routing, theme, polled data.

import type { GuestsResponse, JobsResponse, StatusResponse } from '../../../shared/types.ts';
import { getJson } from './api.ts';
import { setTimeZone } from './format.ts';

// ---- clock (drives relative times) ----
export const clock = $state({ now: Math.floor(Date.now() / 1000) });
setInterval(() => (clock.now = Math.floor(Date.now() / 1000)), 15_000);

// ---- routing (hash based, no server routes needed) ----
export type View = 'overview' | 'history' | 'guests' | 'orphans';
const VIEWS: View[] = ['overview', 'history', 'guests', 'orphans'];

function parseHash(): { view: View; params: URLSearchParams } {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path = '', query = ''] = raw.split('?');
  const view = (VIEWS as string[]).includes(path) ? (path as View) : 'overview';
  return { view, params: new URLSearchParams(query) };
}

export const route = $state(parseHash());
window.addEventListener('hashchange', () => Object.assign(route, parseHash()));

export function navigate(view: View, params?: Record<string, string>): void {
  const q = params ? new URLSearchParams(params).toString() : '';
  location.hash = `#/${view === 'overview' ? '' : view}${q ? '?' + q : ''}`;
}

// ---- theme: system (default), light or dark; a preference, never enforced ----
export type ThemeChoice = 'system' | 'light' | 'dark';
function readTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem('theme');
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}
export const theme = $state({ choice: readTheme() });
export function applyTheme(choice: ThemeChoice): void {
  theme.choice = choice;
  if (choice === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', choice);
  try {
    if (choice === 'system') localStorage.removeItem('theme');
    else localStorage.setItem('theme', choice);
  } catch {
    /* storage unavailable */
  }
}
applyTheme(theme.choice);

// ---- polled data ----
interface Polled<T> {
  data: T | undefined;
  error: string | undefined;
  loading: boolean;
}

export const status = $state<Polled<StatusResponse>>({ data: undefined, error: undefined, loading: true });
export const jobs = $state<Polled<JobsResponse>>({ data: undefined, error: undefined, loading: true });
export const guests = $state<Polled<GuestsResponse>>({ data: undefined, error: undefined, loading: true });

async function load<T>(target: Polled<T>, path: string): Promise<void> {
  try {
    target.data = await getJson<T>(path);
    target.error = undefined;
  } catch (e) {
    target.error = e instanceof Error ? e.message : String(e);
  } finally {
    target.loading = false;
  }
}

let guestsWanted = false;
export function wantGuests(): void {
  if (!guestsWanted) {
    guestsWanted = true;
    void load(guests, '/api/guests');
  }
}

let timer: ReturnType<typeof setTimeout> | undefined;
let lastGuests = 0;
export async function refresh(): Promise<void> {
  if (timer) clearTimeout(timer);
  await Promise.all([load(status, '/api/status'), load(jobs, '/api/jobs')]);
  if (status.data) {
    clock.now = status.data.now;
    setTimeZone(status.data.displayTimeZone);
  }
  if (guestsWanted && Date.now() - lastGuests > 60_000) {
    lastGuests = Date.now();
    void load(guests, '/api/guests');
  }
  const running = (status.data?.counts.running ?? 0) > 0;
  const delay = document.hidden ? 60_000 : running ? 5_000 : 15_000;
  timer = setTimeout(() => void refresh(), delay);
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void refresh();
});

/** PBS instance id → label */
export function pbsLabels(): Map<string, string> {
  return new Map((status.data?.sources ?? []).filter((s) => s.source === 'pbs').map((s) => [s.instance, s.label]));
}
