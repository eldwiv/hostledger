import { addDays, addMonths, diffDays, iso, parts, startOfMonth, startOfYear } from './dates';
import type { ISODate } from './types';

/** Half-open date range: start inclusive, end exclusive. */
export interface Range {
  start: ISODate;
  end: ISODate;
}

export type PeriodKey = 'last30' | 'last90' | 'last12m' | 'mtd' | 'ytd' | 'lastYear';
export type Interval = 'day' | 'month' | 'year';

export const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: 'last30', label: 'Last 30 days' },
  { key: 'last90', label: 'Last 90 days' },
  { key: 'last12m', label: 'Last 12 months' },
  { key: 'mtd', label: 'Month to date' },
  { key: 'ytd', label: 'Year to date' },
  { key: 'lastYear', label: 'Last calendar year' },
];

export function periodLabel(key: PeriodKey): string {
  return PERIODS.find((p) => p.key === key)?.label ?? key;
}

/** Resolves a period to a concrete range. Periods that run "to date" include today. */
export function resolvePeriod(key: PeriodKey, today: ISODate): Range {
  const end = addDays(today, 1);
  switch (key) {
    case 'last30':
      return { start: addDays(end, -30), end };
    case 'last90':
      return { start: addDays(end, -90), end };
    case 'last12m':
      return { start: addMonths(end, -12), end };
    case 'mtd':
      return { start: startOfMonth(today), end };
    case 'ytd':
      return { start: startOfYear(today), end };
    case 'lastYear': {
      const y = parts(today).y - 1;
      return { start: iso(y, 1, 1), end: iso(y + 1, 1, 1) };
    }
  }
}

/** The range of equal length immediately before `r`. Calendar-year periods map to the previous year. */
export function previousRange(r: Range): Range {
  const len = diffDays(r.start, r.end);
  const p = parts(r.start);
  if (p.m === 1 && p.d === 1 && r.end === iso(p.y + 1, 1, 1)) {
    return { start: iso(p.y - 1, 1, 1), end: r.start };
  }
  return { start: addDays(r.start, -len), end: r.start };
}

export function rangeDays(r: Range): number {
  return Math.max(0, diffDays(r.start, r.end));
}

/** Splits a range into buckets by interval; edge buckets are clipped to the range. */
export function buckets(r: Range, interval: Interval): Range[] {
  const out: Range[] = [];
  let cur = r.start;
  let guard = 0;
  while (cur < r.end && guard++ < 5000) {
    let next: ISODate;
    if (interval === 'day') next = addDays(cur, 1);
    else if (interval === 'month') next = addMonths(startOfMonth(cur), 1);
    else next = iso(parts(cur).y + 1, 1, 1);
    if (next > r.end) next = r.end;
    out.push({ start: cur, end: next });
    cur = next;
  }
  return out;
}
