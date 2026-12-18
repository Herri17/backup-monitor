// German formatting: TT.MM.JJJJ HH:MM, relative times like "in 3 h".

// Replaced by displayTimeZone from /api/status on the first refresh.
let timeZone = 'UTC';

export function setTimeZone(tz: string): void {
  timeZone = tz;
  formatters.clear();
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function fmt(key: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('de-DE', { timeZone, ...opts });
    formatters.set(key, f);
  }
  return f;
}

function parts(t: number, key: string, opts: Intl.DateTimeFormatOptions): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of fmt(key, opts).formatToParts(new Date(t * 1000))) out[p.type] = p.value;
  return out;
}

/** 18.10.2026 14:05 */
export function dateTime(t: number | undefined): string {
  if (t === undefined) return '–';
  const p = parts(t, 'dt', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return `${p.day}.${p.month}.${p.year} ${p.hour}:${p.minute}`;
}

/** 18.10.2026 */
export function date(t: number | undefined): string {
  if (t === undefined) return '–';
  const p = parts(t, 'd', { day: '2-digit', month: '2-digit', year: 'numeric' });
  return `${p.day}.${p.month}.${p.year}`;
}

/** 14:05 */
export function time(t: number | undefined): string {
  if (t === undefined) return '–';
  const p = parts(t, 't', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return `${p.hour}:${p.minute}`;
}

/** "in 3 h", "vor 12 min", "vor 2 Tagen", "gerade eben" */
export function relative(t: number | undefined, now: number): string {
  if (t === undefined) return '';
  const diff = t - now;
  const abs = Math.abs(diff);
  const future = diff > 0;
  if (abs < 60) return future ? 'gleich' : 'gerade eben';
  let text: string;
  if (abs < 3600) text = `${Math.round(abs / 60)} min`;
  else if (abs < 36 * 3600) text = `${Math.round(abs / 3600)} h`;
  else {
    const days = Math.round(abs / 86400);
    text = days === 1 ? '1 Tag' : `${days} Tagen`; // dative: "in 2 Tagen", "vor 2 Tagen"
  }
  return future ? `in ${text}` : `vor ${text}`;
}

/** "22 s", "4 min 12 s", "1 h 23 min", "2 T 3 h" */
export function duration(seconds: number | undefined): string {
  if (seconds === undefined || seconds < 0) return '–';
  const s = Math.round(seconds);
  if (s < 60) return `${s} s`;
  if (s < 3600) {
    const m = Math.floor(s / 60);
    const r = s % 60;
    return r ? `${m} min ${r} s` : `${m} min`;
  }
  if (s < 86400) {
    const h = Math.floor(s / 3600);
    const m = Math.round((s % 3600) / 60);
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  const d = Math.floor(s / 86400);
  const h = Math.round((s % 86400) / 3600);
  return h ? `${d} T ${h} h` : `${d} T`;
}

const UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
export function bytes(n: number | undefined): string {
  if (n === undefined) return '–';
  let v = n;
  let i = 0;
  while (v >= 1024 && i < UNITS.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toLocaleString('de-DE', { maximumFractionDigits: v < 10 && i > 0 ? 2 : 1 })} ${UNITS[i]}`;
}

export function percent(fraction: number): string {
  return `${Math.round(fraction * 100)} %`;
}

/** Calendar day in the display time zone, "2026-10-18", for grouping by day. */
export function dayKey(t: number): string {
  const p = parts(t, 'day', { day: '2-digit', month: '2-digit', year: 'numeric' });
  return `${p.year}-${p.month}-${p.day}`;
}

/** Short weekday and day of month, "Mo 18". */
export function dayLabel(t: number): { weekday: string; day: string } {
  const p = parts(t, 'wd', { weekday: 'short', day: 'numeric' });
  return { weekday: (p.weekday ?? '').replace('.', ''), day: p.day ?? '' };
}
