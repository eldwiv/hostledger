import { describe, expect, it } from 'vitest';
import { isSpanStart, monthTitle, monthWeeks, shiftMonth, summarise, unitMonth } from './calendar';
import type { Booking, SyncedEvent } from './types';

let n = 0;
const bk = (o: Partial<Booking>): Booking => ({
  id: `b${++n}`,
  propertyId: 'p1',
  guestName: 'Guest',
  checkIn: '2026-12-10',
  checkOut: '2026-12-13',
  amount: 300,
  channel: 'direct',
  status: 'confirmed',
  payoutReceived: false,
  cleanerId: null,
  notes: '',
  source: 'manual',
  ...o,
});
const ev = (o: Partial<SyncedEvent>): SyncedEvent => ({
  id: `e${++n}`,
  propertyId: 'p1',
  uid: 'u',
  summary: 'Reserved',
  checkIn: '2026-12-20',
  checkOut: '2026-12-22',
  importedAt: '',
  state: 'pending',
  ...o,
});
const day = (weeks: ReturnType<typeof unitMonth>, date: string) => weeks.flat().find((d) => d.date === date)!;

describe('monthWeeks', () => {
  it('starts on Monday and covers the whole month', () => {
    const w = monthWeeks('2026-12-15'); // 1 Dec 2026 is a Tuesday
    expect(w[0][0]).toBe('2026-11-30');
    expect(w.flat()).toContain('2026-12-31');
    expect(w.every((r) => r.length === 7)).toBe(true);
    expect(w.at(-1)!.at(-1)).toBe('2027-01-03');
  });
  it('handles a month that starts on Monday', () => {
    expect(monthWeeks('2027-02-01')[0][0]).toBe('2027-02-01');
  });
  it('titles and shifts months across the year boundary', () => {
    expect(monthTitle('2026-12-05')).toBe('December 2026');
    expect(shiftMonth('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftMonth('2027-01-15', -1)).toBe('2026-12-01');
  });
});

describe('unitMonth', () => {
  it('books the nights from check-in up to, not including, check-out', () => {
    const b = bk({});
    const w = unitMonth([b], [], 'p1', '2026-12-01');
    expect(day(w, '2026-12-09').bookings).toEqual([]);
    expect(day(w, '2026-12-10').bookings).toEqual([b]);
    expect(day(w, '2026-12-12').bookings).toEqual([b]);
    expect(day(w, '2026-12-13').bookings).toEqual([]);
    expect(day(w, '2026-12-13').checkOuts).toEqual([b]);
  });

  it('spans a month boundary correctly in both months', () => {
    const b = bk({ checkIn: '2026-12-30', checkOut: '2027-01-03' });
    const dec = unitMonth([b], [], 'p1', '2026-12-01');
    const jan = unitMonth([b], [], 'p1', '2027-01-01');
    expect(day(dec, '2026-12-30').bookings).toEqual([b]);
    expect(day(dec, '2026-12-31').bookings).toEqual([b]);
    expect(day(jan, '2027-01-02').bookings).toEqual([b]);
    expect(day(jan, '2027-01-03').bookings).toEqual([]);
    expect(summarise(dec).bookedNights).toBe(2);
    expect(summarise(jan).bookedNights).toBe(2);
    expect(day(dec, '2027-01-01').inMonth).toBe(false);
  });

  it('never mixes units', () => {
    const a = bk({ propertyId: 'p1' });
    const b = bk({ propertyId: 'p2', checkIn: '2026-12-11', checkOut: '2026-12-12' });
    const w1 = unitMonth([a, b], [], 'p1', '2026-12-01');
    const w2 = unitMonth([a, b], [], 'p2', '2026-12-01');
    expect(day(w1, '2026-12-11').bookings).toEqual([a]);
    expect(day(w1, '2026-12-11').conflict).toBe(false);
    expect(day(w2, '2026-12-11').bookings).toEqual([b]);
    expect(day(w2, '2026-12-10').bookings).toEqual([]);
  });

  it('ignores cancelled bookings and dismissed or accepted imports', () => {
    const w = unitMonth([bk({ status: 'cancelled' })], [ev({ state: 'dismissed' }), ev({ state: 'accepted' })], 'p1', '2026-12-01');
    expect(w.flat().every((d) => d.bookings.length === 0 && d.pending.length === 0)).toBe(true);
  });

  it('flags overlapping bookings and keeps both', () => {
    const a = bk({ guestName: 'A' });
    const b = bk({ guestName: 'B', checkIn: '2026-12-12', checkOut: '2026-12-14' });
    const w = unitMonth([a, b], [], 'p1', '2026-12-01');
    expect(day(w, '2026-12-11').conflict).toBe(false);
    expect(day(w, '2026-12-12').conflict).toBe(true);
    expect(day(w, '2026-12-12').bookings.map((x) => x.guestName)).toEqual(['A', 'B']);
    expect(day(w, '2026-12-13').conflict).toBe(false);
    expect(summarise(w).conflictNights).toBe(1);
  });

  it('treats same-day turnover as no conflict', () => {
    const a = bk({});
    const b = bk({ checkIn: '2026-12-13', checkOut: '2026-12-15' });
    const w = unitMonth([a, b], [], 'p1', '2026-12-01');
    expect(day(w, '2026-12-13').conflict).toBe(false);
    expect(day(w, '2026-12-13').bookings).toEqual([b]);
    expect(day(w, '2026-12-13').checkOuts).toEqual([a]);
  });

  it('shows pending imports separately and flags them when they overlap a booking', () => {
    const p = ev({ checkIn: '2026-12-12', checkOut: '2026-12-14' });
    const w = unitMonth([bk({})], [p], 'p1', '2026-12-01');
    expect(day(w, '2026-12-12').conflict).toBe(true);
    expect(day(w, '2026-12-13').pending).toEqual([p]);
    expect(day(w, '2026-12-13').conflict).toBe(false);
    const s = summarise(w);
    expect(s.pendingNights).toBe(1);
    expect(s.availableNights).toBe(31 - 3 - 1);
  });
});

describe('summary and labels', () => {
  it('lists each booking once and counts nights', () => {
    const a = bk({ amount: 450 });
    const w = unitMonth([a], [], 'p1', '2026-12-01');
    const s = summarise(w);
    expect(s.bookingsInMonth).toEqual([a]);
    expect(s.bookedNights).toBe(3);
    expect(s.availableNights).toBe(28);
  });
  it('is empty for a unit with no bookings', () => {
    const s = summarise(unitMonth([], [], 'p1', '2026-12-01'));
    expect(s).toEqual({ bookedNights: 0, availableNights: 31, pendingNights: 0, conflictNights: 0, bookingsInMonth: [] });
  });
  it('labels a span on check-in, each Monday and the first of the month', () => {
    const b = { checkIn: '2026-11-28' };
    expect(isSpanStart(b, '2026-11-28', '2026-11-01')).toBe(true);
    expect(isSpanStart(b, '2026-11-29', '2026-11-01')).toBe(false);
    expect(isSpanStart(b, '2026-11-30', '2026-11-01')).toBe(true); // Monday
    expect(isSpanStart(b, '2026-12-01', '2026-12-01')).toBe(true); // first of month
    expect(isSpanStart(b, '2026-12-02', '2026-12-01')).toBe(false);
  });
});
