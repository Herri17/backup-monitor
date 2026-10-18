import { describe, expect, it } from 'vitest';
import { CalendarError, nextRun, occurredBetween, parseCalendarEvent, validateCalendarEvent } from '../server/schedule/calendar.ts';
import { zonedToUtc } from '../server/schedule/tz.ts';

const TZ = 'Europe/Berlin';
/** Unix seconds of a Berlin wall-clock time. */
const berlin = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0) => zonedToUtc(y, mo, d, h, mi, s, TZ) / 1000;
const iso = (t: number | undefined) => (t === undefined ? undefined : new Date(t * 1000).toISOString());

describe('next-run matches the values PVE and PBS reported (2026-10-18 ~17:40)', () => {
  // Captured from the live APIs; "after" is the capture time.
  const after = berlin(2026, 10, 18, 17, 40);
  const cases: [string, number][] = [
    ['02:00', 1792368000], // PVE "Local only"
    ['01:30', 1792366200], // PVE "Offsite"
    ['sun 03:00', 1792893600], // GC ds-offsite
    ['sat 06:00', 1792814400], // GC ds-remote
    ['sat 22:00', 1792872000], // GC ds-local
    ['21:00', 1792350000], // prune-local
    ['21:15', 1792350900], // prune-offsite
    ['21:30', 1792351800], // prune-remote
    ['04:00', 1792375200], // verify-local-neu
    ['04:15', 1792376100], // verify-offsite-neu
    ['sun *-*-8..14 06:00', 1794114000], // verify-remote
    ['sun *-*-1..7 03:00', 1793498400], // verify-local-voll
    ['05:00', 1792378800], // sync-remote
  ];
  for (const [schedule, expected] of cases) {
    it(schedule, () => expect(iso(nextRun(schedule, after, TZ))).toBe(iso(expected)));
  }
});

describe('examples from the Proxmox documentation', () => {
  const after = berlin(2026, 10, 14, 10, 7); // Wednesday
  const expectations: [string, [number, number, number, number, number]][] = [
    ['mon,tue,wed,thu,fri', [2026, 10, 15, 0, 0]],
    ['mon..fri', [2026, 10, 15, 0, 0]],
    ['sat,sun', [2026, 10, 17, 0, 0]],
    ['sat..sun', [2026, 10, 17, 0, 0]],
    ['mon,wed,fri', [2026, 10, 16, 0, 0]],
    ['12:05', [2026, 10, 14, 12, 5]],
    ['*/5', [2026, 10, 14, 10, 10]],
    ['0/5', [2026, 10, 14, 10, 10]],
    ['mon..wed 30/10', [2026, 10, 14, 10, 30]],
    ['mon..fri 8..17,22:0/15', [2026, 10, 14, 10, 15]],
    ['fri 12..13:5/20', [2026, 10, 16, 12, 5]],
    ['12,14,16,18,20,22:5', [2026, 10, 14, 12, 5]],
    ['*', [2026, 10, 14, 10, 8]],
    ['*:*', [2026, 10, 14, 10, 8]],
    ['*-05', [2026, 11, 5, 0, 0]],
    ['sat *-1..7 15:00', [2026, 11, 7, 15, 0]],
    ['hourly', [2026, 10, 14, 11, 0]],
    ['daily', [2026, 10, 15, 0, 0]],
    ['weekly', [2026, 10, 19, 0, 0]],
    ['monthly', [2026, 11, 1, 0, 0]],
    ['yearly', [2027, 1, 1, 0, 0]],
    ['quarterly', [2027, 1, 1, 0, 0]],
    ['semiannually', [2027, 1, 1, 0, 0]],
    ['2027-03-01 08:00', [2027, 3, 1, 8, 0]],
    ['fri..mon 06:00', [2026, 10, 16, 6, 0]],
    ['Mon..Fri 08:00', [2026, 10, 15, 8, 0]],
  ];
  for (const [schedule, [y, mo, d, h, mi]] of expectations) {
    it(schedule, () => expect(iso(nextRun(schedule, after, TZ))).toBe(iso(berlin(y, mo, d, h, mi))));
  }

  it('one-off date in the past has no next run', () => {
    expect(nextRun('2015-10-21', after, TZ)).toBeUndefined();
  });

  it('seconds field', () => {
    expect(iso(nextRun('*:*:30', after, TZ))).toBe(iso(berlin(2026, 10, 14, 10, 7, 30)));
  });

  it('result is strictly after the reference time', () => {
    const t = berlin(2026, 10, 14, 12, 5);
    expect(iso(nextRun('12:05', t, TZ))).toBe(iso(berlin(2026, 10, 15, 12, 5)));
  });

  it('31st only in months that have one', () => {
    expect(iso(nextRun('*-*-31 01:00', berlin(2026, 11, 1), TZ))).toBe(iso(berlin(2026, 12, 31, 1, 0)));
  });

  it('29th of February', () => {
    expect(iso(nextRun('*-02-29', berlin(2026, 3, 1), TZ))).toBe(iso(berlin(2028, 2, 29)));
  });

  it('year repetition', () => {
    expect(iso(nextRun('2026/2-01-01', berlin(2026, 6, 1), TZ))).toBe(iso(berlin(2028, 1, 1)));
  });
});

describe('daylight saving time in Europe/Berlin', () => {
  it('spring forward: 02:30 does not exist on 2027-03-28 and moves to 03:30 CEST', () => {
    const t = nextRun('02:30', berlin(2027, 3, 28, 0, 0), TZ);
    expect(iso(t)).toBe('2027-03-28T01:30:00.000Z');
  });

  it('spring forward: 03:00 is unaffected', () => {
    expect(iso(nextRun('03:00', berlin(2027, 3, 28, 0, 0), TZ))).toBe('2027-03-28T01:00:00.000Z');
  });

  it('fall back: 02:30 on 2026-10-25 runs once, at the first occurrence (CEST)', () => {
    const first = nextRun('02:30', berlin(2026, 10, 25, 0, 0), TZ);
    expect(iso(first)).toBe('2026-10-25T00:30:00.000Z');
    const second = nextRun('02:30', first!, TZ);
    expect(iso(second)).toBe('2026-10-26T01:30:00.000Z');
  });

  it('daily 02:00 keeps the wall clock across the transition', () => {
    expect(iso(nextRun('02:00', berlin(2026, 10, 24, 12), TZ))).toBe('2026-10-25T00:00:00.000Z'); // CEST
    expect(iso(nextRun('02:00', berlin(2026, 10, 25, 12), TZ))).toBe('2026-10-26T01:00:00.000Z'); // CET
  });

  it('every 15 minutes during the repeated hour does not go backwards', () => {
    let t = Date.UTC(2026, 9, 25, 0, 50) / 1000; // 02:50 CEST
    const seen: number[] = [];
    for (let i = 0; i < 6; i++) {
      t = nextRun('*:0/15', t, TZ)!;
      seen.push(t);
    }
    for (let i = 1; i < seen.length; i++) expect(seen[i]!).toBeGreaterThan(seen[i - 1]!);
  });

  it('also works for other zones', () => {
    expect(iso(nextRun('09:00', Date.UTC(2026, 9, 18, 0, 0) / 1000, 'America/New_York'))).toBe('2026-10-18T13:00:00.000Z');
  });
});

describe('occurredBetween', () => {
  it('detects a scheduled start near a task start', () => {
    const start = berlin(2026, 10, 18, 2, 0, 1);
    expect(occurredBetween('02:00', start - 600, start + 60, TZ)).toBe(true);
    expect(occurredBetween('01:30', start - 600, start + 60, TZ)).toBe(false);
  });
});

describe('parser errors', () => {
  const bad = ['', 'foo', '25:00', '12:60', 'mon..xyz', '*-13-01', '0/0', '12:00 mon', '1..', '*-*-*-*', '10:00 11:00'];
  for (const input of bad) {
    it(`rejects "${input}"`, () => {
      expect(() => parseCalendarEvent(input)).toThrow(CalendarError);
      expect(validateCalendarEvent(input)).toBeTypeOf('string');
    });
  }
  it('accepts valid input', () => expect(validateCalendarEvent('sun *-*-8..14 06:00')).toBeUndefined());
});
