import type { ISODate } from './types';

const DAY = 86_400_000;

export function dayNum(d: ISODate): number {
  const [y, m, dd] = d.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, dd) / DAY);
}

export function fromDayNum(n: number): ISODate {
  return new Date(n * DAY).toISOString().slice(0, 10);
}

export function addDays(d: ISODate, n: number): ISODate {
  return fromDayNum(dayNum(d) + n);
}

export function diffDays(a: ISODate, b: ISODate): number {
  return dayNum(b) - dayNum(a);
}

export function parts(d: ISODate): { y: number; m: number; d: number } {
  const [y, m, dd] = d.split('-').map(Number);
  return { y, m, d: dd };
}

export function iso(y: number, m: number, d: number): ISODate {
  // Normalises overflowing months (m may be 0 or 13 etc.).
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Adds months, clamping the day to the target month's length (Jan 31 + 1 month = Feb 28/29). */
export function addMonths(d: ISODate, n: number, anchorDay?: number): ISODate {
  const p = parts(d);
  const total = p.y * 12 + (p.m - 1) + n;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  const day = Math.min(anchorDay ?? p.d, daysInMonth(y, m));
  return iso(y, m, day);
}

export function startOfMonth(d: ISODate): ISODate {
  const p = parts(d);
  return iso(p.y, p.m, 1);
}

export function startOfYear(d: ISODate): ISODate {
  return iso(parts(d).y, 1, 1);
}

/** Today's date in the user's local time zone. */
export function localToday(now: Date = new Date()): ISODate {
  return iso(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function maxDate(a: ISODate, b: ISODate): ISODate {
  return a > b ? a : b;
}
export function minDate(a: ISODate, b: ISODate): ISODate {
  return a < b ? a : b;
}

/** Number of overlapping days between [aStart, aEnd) and [bStart, bEnd). */
export function overlapDays(aStart: ISODate, aEnd: ISODate, bStart: ISODate, bEnd: ISODate): number {
  const s = Math.max(dayNum(aStart), dayNum(bStart));
  const e = Math.min(dayNum(aEnd), dayNum(bEnd));
  return Math.max(0, e - s);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatDate(d: ISODate, opts: { year?: boolean } = { year: true }): string {
  const p = parts(d);
  return `${p.d} ${MONTHS[p.m - 1]}${opts.year === false ? '' : ` ${p.y}`}`;
}

export function monthLabel(d: ISODate): string {
  const p = parts(d);
  return `${MONTHS[p.m - 1]} ${String(p.y).slice(2)}`;
}
