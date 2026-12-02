/**
 * Month calendar for one unit, built from the same records as the bookings list.
 * A booking occupies the nights [checkIn, checkOut): the check-out date itself is free
 * (a same-day turnover is not a conflict). Cancelled bookings don't occupy dates.
 * Imported calendar events still awaiting review (db.synced, state 'pending') are shown
 * separately: they have no amount, and they are not bookings until accepted.
 */
import { addDays, addMonths, parts, startOfMonth } from './dates';
import type { Booking, ISODate, SyncedEvent } from './types';

export interface CalendarDay {
  date: ISODate;
  /** False for leading/trailing days that belong to the previous/next month. */
  inMonth: boolean;
  /** Confirmed bookings on this unit whose stay includes this night. */
  bookings: Booking[];
  /** Imported events awaiting review that include this night. */
  pending: SyncedEvent[];
  /** Bookings checking out this morning (the night itself is free unless another stay starts). */
  checkOuts: Booking[];
  /** More than one occupant for this night (bookings and/or pending imports). */
  conflict: boolean;
}

const occupies = (s: { checkIn: ISODate; checkOut: ISODate }, date: ISODate) => s.checkIn <= date && date < s.checkOut;

/** Weeks (Monday first) covering the month that contains `monthDate`. */
export function monthWeeks(monthDate: ISODate): ISODate[][] {
  const first = startOfMonth(monthDate);
  const offset = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  const start = addDays(first, -offset);
  const next = addMonths(first, 1);
  const weeks: ISODate[][] = [];
  let d = start;
  while (d < next) {
    const week: ISODate[] = [];
    for (let i = 0; i < 7; i++) {
      week.push(d);
      d = addDays(d, 1);
    }
    weeks.push(week);
  }
  return weeks;
}

/** Calendar days for one unit and month. Never mixes units: everything is filtered by propertyId. */
export function unitMonth(bookings: Booking[], synced: SyncedEvent[], propertyId: string, monthDate: ISODate): CalendarDay[][] {
  const mine = bookings.filter((b) => b.propertyId === propertyId && b.status === 'confirmed');
  const pendingMine = synced.filter((s) => s.propertyId === propertyId && s.state === 'pending');
  const { m } = parts(startOfMonth(monthDate));
  return monthWeeks(monthDate).map((week) =>
    week.map((date) => {
      const here = mine.filter((b) => occupies(b, date)).sort((a, b) => a.checkIn.localeCompare(b.checkIn));
      const pending = pendingMine.filter((s) => occupies(s, date));
      return {
        date,
        inMonth: parts(date).m === m,
        bookings: here,
        pending,
        checkOuts: mine.filter((b) => b.checkOut === date),
        conflict: here.length + pending.length > 1,
      };
    }),
  );
}

/**
 * Whether a booking's label (guest and amount) should be drawn on this day: on check-in,
 * and again at the start of each week row and of the month, so every visible span is labelled.
 */
export function isSpanStart(b: { checkIn: ISODate }, date: ISODate, monthStart: ISODate): boolean {
  if (b.checkIn === date) return true;
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return weekday === 0 || date === monthStart;
}

export interface MonthSummary {
  /** Nights of this month (in-month days only) with at least one confirmed booking. */
  bookedNights: number;
  /** In-month nights with no booking and no pending import. */
  availableNights: number;
  /** In-month nights covered only by an import awaiting review. */
  pendingNights: number;
  conflictNights: number;
  /** Distinct confirmed bookings with at least one night in this month. */
  bookingsInMonth: Booking[];
}

export function summarise(days: CalendarDay[][]): MonthSummary {
  const inMonth = days.flat().filter((d) => d.inMonth);
  const ids = new Map<string, Booking>();
  for (const d of inMonth) for (const b of d.bookings) ids.set(b.id, b);
  return {
    bookedNights: inMonth.filter((d) => d.bookings.length > 0).length,
    availableNights: inMonth.filter((d) => d.bookings.length === 0 && d.pending.length === 0).length,
    pendingNights: inMonth.filter((d) => d.bookings.length === 0 && d.pending.length > 0).length,
    conflictNights: inMonth.filter((d) => d.conflict).length,
    bookingsInMonth: [...ids.values()].sort((a, b) => a.checkIn.localeCompare(b.checkIn)),
  };
}

export function monthTitle(monthDate: ISODate): string {
  const { y, m } = parts(monthDate);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export function shiftMonth(monthDate: ISODate, n: number): ISODate {
  return addMonths(startOfMonth(monthDate), n);
}

/** Day offset helper for keyboard navigation within the visible grid. */
export function moveDate(date: ISODate, by: number): ISODate {
  return addDays(date, by);
}

export function sameMonth(a: ISODate, b: ISODate): boolean {
  const pa = parts(a);
  const pb = parts(b);
  return pa.y === pb.y && pa.m === pb.m;
}

