/**
 * Australia/Sydney calendar-date helpers for NSW Selective study streaks, daily goals,
 * and daily focus plans so day boundaries flip at midnight Sydney time rather than UTC.
 */

export const SYDNEY_TIME_ZONE = 'Australia/Sydney';

const sydneyDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: SYDNEY_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const sydneyOffsetFormatter = new Intl.DateTimeFormat('en-AU', {
  timeZone: SYDNEY_TIME_ZONE,
  timeZoneName: 'shortOffset',
});

/** Returns `YYYY-MM-DD` in Australia/Sydney time. */
export function getSydneyDateString(input: Date | string | number = new Date()): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    return sydneyDateFormatter.format(new Date());
  }
  return sydneyDateFormatter.format(date);
}

/** Shifts a `YYYY-MM-DD` string by `deltaDays` without local/DST drift. */
export function shiftDateString(ymd: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!match) return ymd;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day, 12, 0, 0) + deltaDays * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

function getSydneyOffsetMinutesAt(utcMs: number): number {
  const parts = sydneyOffsetFormatter.formatToParts(new Date(utcMs));
  const tz = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'GMT+10';
  const match = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(tz);
  if (!match) return 600;
  const sign = match[1] === '-' ? -1 : 1;
  const hours = Number(match[2]);
  const mins = match[3] ? Number(match[3]) : 0;
  return sign * (hours * 60 + mins);
}

/**
 * Returns the exact UTC ISO `[startIso, endIso)` interval covering a Sydney calendar day (`YYYY-MM-DD`).
 * Handles both AEST (UTC+10) and AEDT (UTC+11) transitions cleanly.
 */
export function getSydneyDayUtcRange(ymd: string): { startIso: string; endIso: string } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  const toMidnightUtcMs = (y: number, m: number, d: number): number => {
    // Start with a UTC+10 guess, then refine once using the exact Sydney offset at that instant.
    let guess = Date.UTC(y, m - 1, d, 0, 0, 0) - 10 * 3_600_000;
    const off1 = getSydneyOffsetMinutesAt(guess);
    guess = Date.UTC(y, m - 1, d, 0, 0, 0) - off1 * 60_000;
    const off2 = getSydneyOffsetMinutesAt(guess);
    if (off2 !== off1) {
      guess = Date.UTC(y, m - 1, d, 0, 0, 0) - off2 * 60_000;
    }
    return guess;
  };

  const nextYmd = shiftDateString(ymd, 1);
  const nextMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(nextYmd)!;
  const startMs = toMidnightUtcMs(year, month, day);
  const endMs = toMidnightUtcMs(Number(nextMatch[1]), Number(nextMatch[2]), Number(nextMatch[3]));
  return {
    startIso: new Date(startMs).toISOString(),
    endIso: new Date(endMs).toISOString(),
  };
}
