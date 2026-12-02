import { describe, expect, it } from 'vitest';
import { allConflicts, findConflicts, guestInitial, matchesBookingSearch } from './bookings';
import type { Booking } from './types';

let n = 0;
const bk = (o: Partial<Booking>): Booking => ({
  id: `b${++n}`,
  propertyId: 'p1',
  guestName: 'Guest',
  checkIn: '2026-12-10',
  checkOut: '2026-12-14',
  amount: 100,
  channel: 'airbnb',
  status: 'confirmed',
  payoutReceived: false,
  cleanerId: null,
  notes: '',
  source: 'manual',
  ...o,
});

describe('findConflicts', () => {
  const existing = bk({ id: 'x' });
  it('flags overlapping confirmed stays on the same property', () => {
    expect(findConflicts([existing], { propertyId: 'p1', checkIn: '2026-12-12', checkOut: '2026-12-15' })).toEqual([existing]);
    expect(findConflicts([existing], { propertyId: 'p1', checkIn: '2026-12-08', checkOut: '2026-12-20' })).toEqual([existing]);
  });
  it('treats same-day checkout and check-in as no conflict', () => {
    expect(findConflicts([existing], { propertyId: 'p1', checkIn: '2026-12-14', checkOut: '2026-12-16' })).toEqual([]);
    expect(findConflicts([existing], { propertyId: 'p1', checkIn: '2026-12-08', checkOut: '2026-12-10' })).toEqual([]);
  });
  it('ignores other properties, cancelled bookings, itself, and cancelled or invalid candidates', () => {
    expect(findConflicts([existing], { propertyId: 'p2', checkIn: '2026-12-12', checkOut: '2026-12-13' })).toEqual([]);
    expect(findConflicts([bk({ status: 'cancelled' })], { propertyId: 'p1', checkIn: '2026-12-12', checkOut: '2026-12-13' })).toEqual([]);
    expect(findConflicts([existing], { id: 'x', propertyId: 'p1', checkIn: '2026-12-10', checkOut: '2026-12-14' })).toEqual([]);
    expect(findConflicts([existing], { propertyId: 'p1', checkIn: '2026-12-12', checkOut: '2026-12-13', status: 'cancelled' })).toEqual([]);
    expect(findConflicts([existing], { propertyId: 'p1', checkIn: '2026-12-12', checkOut: '' })).toEqual([]);
  });
});

describe('allConflicts', () => {
  it('lists each overlapping pair once across interleaved properties', () => {
    const a = bk({ id: 'a', checkIn: '2026-12-01', checkOut: '2026-12-10' });
    const other = bk({ id: 'o', propertyId: 'p2', checkIn: '2026-12-02', checkOut: '2026-12-03' });
    const b = bk({ id: 'b', checkIn: '2026-12-05', checkOut: '2026-12-07' });
    const turnover = bk({ id: 't', checkIn: '2026-12-10', checkOut: '2026-12-12' });
    const pairs = allConflicts([turnover, b, other, a]);
    expect(pairs.map(([x, y]) => `${x.id}-${y.id}`)).toEqual(['a-b']);
  });
});

describe('matchesBookingSearch', () => {
  it('matches guest name or payment reference, case- and space-insensitive', () => {
    const b = bk({ guestName: 'Jane Guest', paymentRef: 'SJK4 8XY21Q' });
    expect(matchesBookingSearch(b, 'jane')).toBe(true);
    expect(matchesBookingSearch(b, 'sjk48xy')).toBe(true);
    expect(matchesBookingSearch(b, 'ZZZ')).toBe(false);
    expect(matchesBookingSearch(b, '  ')).toBe(true);
  });
  it('works for older bookings saved without payment fields', () => {
    const old = bk({ guestName: 'Old' });
    delete old.paymentRef;
    delete old.paymentMethod;
    expect(matchesBookingSearch(old, 'abc')).toBe(false);
    expect(matchesBookingSearch(old, 'old')).toBe(true);
  });
});

describe('guestInitial', () => {
  it('uses the first character of the name, upper-cased', () => {
    expect(guestInitial('jane Guest')).toBe('J');
    expect(guestInitial('  Ōtieno ')).toBe('Ō');
    expect(guestInitial('élodie')).toBe('É');
  });
  it('returns null when there is no name, rather than inventing one', () => {
    expect(guestInitial('')).toBeNull();
    expect(guestInitial('   ')).toBeNull();
    expect(guestInitial(undefined)).toBeNull();
  });
});
