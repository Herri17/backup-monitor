// Global reactive state: clock, routing, colour scheme, design, polled data.

import type {
  AuthMeResponse,
  GuestsResponse,
  JobsResponse,
  StatusResponse,
  ThemeInfo,
  ThemesResponse,
} from '../../../shared/types.ts';
import { getJson, onUnauthorized, sendJson } from './api.ts';
import { setTimeZone } from './format.svelte.ts';

// ---- clock (drives relative times) ----
export const clock = $state({ now: Math.floor(Date.now() / 1000) });
setInterval(() => (clock.now = Math.floor(Date.now() / 1000)), 15_000);

// ---- routing (hash based, no server routes needed) ----
export type View = 'overview' | 'history' | 'guests' | 'orphans' | 'settings';
const VIEWS: View[] = ['overview', 'history', 'guests', 'orphans', 'settings'];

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

// ---- colour scheme: system (default), light or dark; a preference, never enforced ----
// scheme.js already set data-scheme before the first paint; this keeps it in sync.
export type SchemeChoice = 'system' | 'light' | 'dark';
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
function readScheme(): SchemeChoice {
  try {
    const v = localStorage.getItem('scheme') ?? localStorage.getItem('theme');
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}
export const scheme = $state({ choice: readScheme(), resolved: 'light' as 'light' | 'dark' });
function resolveScheme(): void {
  scheme.resolved = scheme.choice === 'system' ? (darkQuery.matches ? 'dark' : 'light') : scheme.choice;
  document.documentElement.setAttribute('data-scheme', scheme.resolved);
  updateThemeColor();
}
export function applyScheme(choice: SchemeChoice): void {
  scheme.choice = choice;
  try {
    localStorage.removeItem('theme'); // key of older versions
    if (choice === 'system') localStorage.removeItem('scheme');
    else localStorage.setItem('scheme', choice);
  } catch {
    /* storage unavailable */
  }
  resolveScheme();
}
darkQuery.addEventListener('change', resolveScheme);

// ---- design (theme): server default (THEME) or the user's choice per browser ----
export const design = $state({
  themes: [] as ThemeInfo[],
  defaultId: '',
  /** Chosen theme id, '' = server default. */
  choice: readDesign(),
});
function readDesign(): string {
  try {
    return localStorage.getItem('design') ?? '';
  } catch {
    return '';
  }
}
/** Theme in use: the choice if it (still) exists, otherwise the server default. */
export function activeDesign(): string {
  return design.themes.some((t) => t.id === design.choice) ? design.choice : design.defaultId;
}
function updateThemeColor(): void {
  const t = design.themes.find((x) => x.id === activeDesign());
  const meta = document.querySelector('meta[name="theme-color"]');
  meta?.setAttribute('content', t?.themeColor?.[scheme.resolved] ?? '');
}
export function applyDesign(id: string): void {
  design.choice = id === design.defaultId ? '' : id;
  try {
    if (design.choice) localStorage.setItem('design', design.choice);
    else localStorage.removeItem('design');
  } catch {
    /* storage unavailable */
  }
  const link = document.getElementById('theme-css');
  link?.setAttribute('href', design.choice ? `/theme/${design.choice}/theme.css` : '/theme.css');
  updateThemeColor();
}
export async function loadThemes(): Promise<void> {
  try {
    const r = await getJson<ThemesResponse>('/api/themes');
    design.themes = r.themes;
    design.defaultId = r.default;
    // A stored choice that no longer exists falls back to the default.
    applyDesign(activeDesign());
  } catch {
    /* keep the default theme */
  }
}
resolveScheme();

// ---- own login (optional) ----
export const auth = $state<{ me: AuthMeResponse | undefined; error: string | undefined }>({ me: undefined, error: undefined });

/** Error from the OIDC callback (?auth_error=…), shown once on the login page. */
const AUTH_ERRORS: Record<string, string> = {
  provider: 'Der Anmeldedienst ist nicht erreichbar.',
  rejected: 'Die Anmeldung wurde nicht bestätigt. Bitte erneut versuchen.',
  expired: 'Die Anmeldung hat zu lange gedauert. Bitte erneut versuchen.',
  forbidden: 'Dieses Konto hat keinen Zugriff auf den PBS Monitor.',
};
{
  const p = new URLSearchParams(location.search);
  const code = p.get('auth_error');
  if (code) {
    auth.error = AUTH_ERRORS[code] ?? 'Die Anmeldung ist fehlgeschlagen.';
    history.replaceState(null, '', location.pathname + location.hash);
  }
}

export async function loadMe(): Promise<void> {
  try {
    auth.me = await getJson<AuthMeResponse>('/api/auth/me');
  } catch {
    // older server or network error: behave as without own login
    auth.me ??= { mode: 'open', required: false, authenticated: true, methods: { local: false } };
  }
}

onUnauthorized(() => {
  if (auth.me?.required) void loadMe();
});

export async function logout(): Promise<void> {
  try {
    await sendJson('POST', '/api/auth/logout', {});
  } finally {
    location.reload();
  }
}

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
