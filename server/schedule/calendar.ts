// Proxmox calendar events (the systemd.time subset used by PVE and PBS).
//
// Grammar: [WEEKDAYS] [[YEAR-]MONTH-DAY] [[HOUR:]MINUTE[:SECOND]]
// - WEEKDAYS: list of names or ranges, e.g. "mon..fri", "sat,sun"
// - each numeric field: list of "*", "N", "A..B", "N/STEP", "A..B/STEP", "*/STEP"
// - a time with a single field is a minute ("*/5" = every five minutes)
// - missing time means 00:00, missing date means every day
// - weekday and date must both match
// - shorthands: minutely, hourly, daily, weekly, monthly, yearly/annually,
//   quarterly, semiannually/semi-annually
// See https://pbs.proxmox.com/docs/calendarevents.html

import { zonedToUtc, wallTime } from './tz.ts';

interface Item {
  start: number;
  end: number;
  step: number;
}

export interface CalendarEvent {
  source: string;
  weekdays: Set<number>; // 0 = Sunday
  years: Item[] | null; // null = any
  months: number[];
  days: number[];
  hours: number[];
  minutes: number[];
  seconds: number[];
}

export class CalendarError extends Error {}

const SHORTHANDS: Record<string, string> = {
  minutely: '*:*:0',
  hourly: '*:0:0',
  daily: '0:0:0',
  weekly: 'mon 0:0:0',
  monthly: '*-*-01 0:0:0',
  yearly: '*-01-01 0:0:0',
  annually: '*-01-01 0:0:0',
  quarterly: '*-01,04,07,10-01 0:0:0',
  semiannually: '*-01,07-01 0:0:0',
  'semi-annually': '*-01,07-01 0:0:0',
};

const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tuesday: 2,
  wed: 3, wednesday: 3,
  thu: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
};

function parseNumber(raw: string, field: string): number {
  if (!/^\d+$/.test(raw)) throw new CalendarError(`Ungültiger Wert "${raw}" in ${field}`);
  return Number(raw);
}

function parseItems(spec: string, field: string, min: number, max: number): Item[] {
  if (spec === '') throw new CalendarError(`Leeres Feld ${field}`);
  return spec.split(',').map((part) => {
    let range = part;
    let step = 0;
    const slash = part.indexOf('/');
    if (slash >= 0) {
      range = part.slice(0, slash);
      step = parseNumber(part.slice(slash + 1), field);
      if (step < 1) throw new CalendarError(`Schrittweite 0 in ${field}`);
    }
    let start: number;
    let end: number;
    if (range === '*') {
      start = min;
      end = max;
      if (!step) step = 1;
    } else if (range.includes('..')) {
      const [a, b, ...rest] = range.split('..');
      if (rest.length || a === undefined || b === undefined) throw new CalendarError(`Ungültiger Bereich "${range}" in ${field}`);
      start = parseNumber(a, field);
      end = parseNumber(b, field);
      if (!step) step = 1;
    } else {
      start = parseNumber(range, field);
      // "N/STEP" repeats from N up to the field maximum
      end = step ? max : start;
      if (!step) step = 1;
    }
    if (start < min || end > max || start > end) {
      throw new CalendarError(`Wert außerhalb ${min}..${max} in ${field}: "${part}"`);
    }
    return { start, end, step };
  });
}

function expand(items: Item[]): number[] {
  const values = new Set<number>();
  for (const { start, end, step } of items) {
    for (let v = start; v <= end; v += step) values.add(v);
  }
  return [...values].sort((a, b) => a - b);
}

function parseWeekdays(spec: string): Set<number> {
  const result = new Set<number>();
  for (const part of spec.split(',')) {
    const [a, b, ...rest] = part.split('..');
    if (rest.length) throw new CalendarError(`Ungültiger Wochentag "${part}"`);
    const from = a !== undefined ? WEEKDAYS[a] : undefined;
    if (from === undefined) throw new CalendarError(`Unbekannter Wochentag "${a}"`);
    if (b === undefined) {
      result.add(from);
      continue;
    }
    const to = WEEKDAYS[b];
    if (to === undefined) throw new CalendarError(`Unbekannter Wochentag "${b}"`);
    // Monday-based order so that "sat..sun" and "fri..mon" work
    const idx = (d: number) => (d + 6) % 7;
    let i = idx(from);
    const stop = idx(to);
    for (let n = 0; n < 7; n++) {
      result.add((i + 1) % 7);
      if (i === stop) break;
      i = (i + 1) % 7;
    }
  }
  return result;
}

export function parseCalendarEvent(input: string): CalendarEvent {
  const source = input;
  let text = input.trim().toLowerCase().replace(/\s+/g, ' ');
  if (text === '') throw new CalendarError('Leerer Zeitplan');
  const shorthand = SHORTHANDS[text];
  if (shorthand) text = shorthand;

  let weekdaySpec: string | undefined;
  let dateSpec: string | undefined;
  let timeSpec: string | undefined;
  for (const token of text.split(' ')) {
    if (/^[a-z]/.test(token)) {
      if (weekdaySpec !== undefined || dateSpec !== undefined || timeSpec !== undefined) {
        throw new CalendarError(`Wochentage müssen am Anfang stehen: "${source}"`);
      }
      weekdaySpec = token;
    } else if (token.includes('-')) {
      if (dateSpec !== undefined || timeSpec !== undefined) throw new CalendarError(`Datum doppelt oder nach der Uhrzeit: "${source}"`);
      dateSpec = token;
    } else {
      if (timeSpec !== undefined) throw new CalendarError(`Uhrzeit doppelt: "${source}"`);
      timeSpec = token;
    }
  }

  const weekdays = weekdaySpec ? parseWeekdays(weekdaySpec) : new Set([0, 1, 2, 3, 4, 5, 6]);

  let years: Item[] | null = null;
  let months = expand(parseItems('*', 'Monat', 1, 12));
  let days = expand(parseItems('*', 'Tag', 1, 31));
  if (dateSpec !== undefined) {
    const parts = dateSpec.split('-');
    if (parts.length === 3) {
      if (parts[0] !== '*') years = parseItems(parts[0]!, 'Jahr', 1970, 9999);
      months = expand(parseItems(parts[1]!, 'Monat', 1, 12));
      days = expand(parseItems(parts[2]!, 'Tag', 1, 31));
    } else if (parts.length === 2) {
      months = expand(parseItems(parts[0]!, 'Monat', 1, 12));
      days = expand(parseItems(parts[1]!, 'Tag', 1, 31));
    } else {
      throw new CalendarError(`Ungültiges Datum "${dateSpec}"`);
    }
  }

  let hours = [0];
  let minutes = [0];
  let seconds = [0];
  if (timeSpec !== undefined) {
    const parts = timeSpec.split(':');
    if (parts.length === 1) {
      hours = expand(parseItems('*', 'Stunde', 0, 23));
      minutes = expand(parseItems(parts[0]!, 'Minute', 0, 59));
    } else if (parts.length === 2 || parts.length === 3) {
      hours = expand(parseItems(parts[0]!, 'Stunde', 0, 23));
      minutes = expand(parseItems(parts[1]!, 'Minute', 0, 59));
      if (parts.length === 3) seconds = expand(parseItems(parts[2]!, 'Sekunde', 0, 59));
    } else {
      throw new CalendarError(`Ungültige Uhrzeit "${timeSpec}"`);
    }
  }

  return { source, weekdays, years, months, days, hours, minutes, seconds };
}

function yearMatches(event: CalendarEvent, year: number): boolean {
  if (!event.years) return true;
  return event.years.some((i) => year >= i.start && year <= i.end && (year - i.start) % i.step === 0);
}

function maxYear(event: CalendarEvent): number {
  if (!event.years) return Infinity;
  return Math.max(...event.years.map((i) => i.end));
}

const MAX_DAYS = 366 * 8;

/**
 * First occurrence strictly after `after` (Unix seconds), evaluated in the
 * wall clock of `timeZone`. Returns undefined if there is none within 8 years.
 */
export function nextRun(event: CalendarEvent | string, after: number, timeZone: string): number | undefined {
  const ev = typeof event === 'string' ? parseCalendarEvent(event) : event;
  const afterMs = after * 1000;
  const start = wallTime(afterMs, timeZone);
  const startDay = Date.UTC(start.year, start.month - 1, start.day);
  const afterSecondOfDay = start.hour * 3600 + start.minute * 60 + start.second;
  const lastYear = maxYear(ev);

  for (let k = 0; k <= MAX_DAYS; k++) {
    const date = new Date(startDay + k * 86400_000);
    const y = date.getUTCFullYear();
    if (y > lastYear) return undefined;
    const mo = date.getUTCMonth() + 1;
    const d = date.getUTCDate();
    if (!ev.weekdays.has(date.getUTCDay())) continue;
    if (!ev.months.includes(mo) || !ev.days.includes(d) || !yearMatches(ev, y)) continue;

    for (const h of ev.hours) {
      for (const mi of ev.minutes) {
        for (const s of ev.seconds) {
          // Cheap pre-filter on the first days; the 2 h margin covers DST shifts.
          if (k === 0 && h * 3600 + mi * 60 + s < afterSecondOfDay - 7200) continue;
          const t = zonedToUtc(y, mo, d, h, mi, s, timeZone);
          if (t > afterMs) return Math.floor(t / 1000);
        }
      }
    }
  }
  return undefined;
}

/** True if the schedule had an occurrence in [from, to] (Unix seconds). */
export function occurredBetween(event: CalendarEvent | string, from: number, to: number, timeZone: string): boolean {
  const next = nextRun(event, from - 1, timeZone);
  return next !== undefined && next <= to;
}

/** Validate without throwing; returns the German error message or undefined. */
export function validateCalendarEvent(input: string): string | undefined {
  try {
    parseCalendarEvent(input);
    return undefined;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
