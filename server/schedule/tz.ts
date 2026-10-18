// Wall-clock <-> UTC conversion for an IANA time zone using only Intl.

export interface WallTime {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  hour: number;
  minute: number;
  second: number;
  /** 0 = Sunday … 6 = Saturday */
  weekday: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Throws a RangeError for unknown zones. */
export function assertTimeZone(timeZone: string): void {
  formatter(timeZone);
}

/** Wall-clock time of a UTC instant (milliseconds) in the given zone. */
export function wallTime(utcMs: number, timeZone: string): WallTime {
  const parts = formatter(timeZone).formatToParts(new Date(utcMs));
  const get = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((p) => p.type === type)?.value ?? NaN);
  const year = get('year');
  const month = get('month');
  const day = get('day');
  return {
    year,
    month,
    day,
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
    weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
  };
}

/** Offset of the zone against UTC at the given instant, in milliseconds. */
export function offsetAt(utcMs: number, timeZone: string): number {
  const w = wallTime(utcMs, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

function sameWall(utcMs: number, timeZone: string, y: number, mo: number, d: number, h: number, mi: number, s: number): boolean {
  const w = wallTime(utcMs, timeZone);
  return w.year === y && w.month === mo && w.day === d && w.hour === h && w.minute === mi && w.second === s;
}

/**
 * UTC instant (milliseconds) of a wall-clock time.
 * - Ambiguous times (clocks go back) resolve to the earlier instant.
 * - Non-existent times (clocks go forward) are shifted forward by the size of
 *   the gap, e.g. 02:30 on the spring transition in Europe/Berlin becomes 03:30.
 */
export function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, s: number, timeZone: string): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const before = offsetAt(guess - 12 * 3600_000, timeZone);
  const after = offsetAt(guess + 12 * 3600_000, timeZone);
  const candidates = [...new Set([guess - before, guess - after])]
    .filter((t) => sameWall(t, timeZone, y, mo, d, h, mi, s))
    .sort((a, b) => a - b);
  if (candidates.length > 0) return candidates[0]!;
  // Inside a gap: interpret with the offset that applied before the transition.
  return guess - before;
}
