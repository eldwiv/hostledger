import { describe, expect, it } from 'vitest';
import { completedMonths, utilityCostPerNight } from './metrics';
import { propertyStatement } from './statement';
import { emptyDb, type Booking, type Charge, type Db } from './types';

const booking = (o: Partial<Booking>): Booking => ({
  id: Math.random().toString(36),
  propertyId: 'p1',
  guestName: 'G',
  checkIn: '2026-11-01',
  checkOut: '2026-11-05',
  amount: 400,
  channel: 'airbnb',
  status: 'confirmed',
  payoutReceived: false,
  cleanerId: null,
  notes: '',
  source: 'manual',
  ...o,
});
const charge = (o: Partial<Charge>): Charge => ({
  id: Math.random().toString(36),
  propertyId: 'p1',
  category: 'Electricity',
  description: '',
  amount: 100,
  date: '2026-11-10',
  dueDate: '2026-11-20',
  paid: true,
  recurringId: null,
  source: 'manual',
  ...o,
});
const db = (): Db => ({
  ...emptyDb(),
  properties: [
    { id: 'p1', name: 'Unit A', location: '', listedSince: null, source: 'manual' },
    { id: 'p2', name: 'Unit B', location: '', listedSince: null, source: 'manual' },
  ],
  bookings: [
    booking({}),
    booking({ checkIn: '2026-11-28', checkOut: '2026-12-02', amount: 400 }), // 3 of 4 nights in November
    booking({ checkIn: '2026-11-10', checkOut: '2026-11-12', status: 'cancelled' }),
    booking({ propertyId: 'p2', checkIn: '2026-11-01', checkOut: '2026-11-03' }),
  ],
  charges: [
    charge({}),
    charge({ category: 'Water', amount: 50 }),
    charge({ category: 'Utilities', amount: 30 }),
    charge({ category: 'Cleaning', amount: 70 }),
    charge({ category: 'Electricity', amount: 999, propertyId: null }), // portfolio-wide: excluded
    charge({ category: 'Tax payment', amount: 20 }),
  ],
  settings: { ...emptyDb().settings, taxRate: 10, taxBasis: 'gross' },
});
const NOV = { start: '2026-11-01', end: '2026-12-01' };

describe('propertyStatement', () => {
  it('builds revenue lines, categories, tax and net for one property', () => {
    const s = propertyStatement(db(), 'p1', NOV)!;
    expect(s.lastDay).toBe('2026-11-30');
    expect(s.lines.map((l) => [l.nights, l.revenue, l.partial])).toEqual([
      [4, 400, false],
      [3, 300, true],
    ]);
    expect(s.kpis.grossRevenue).toBe(700);
    expect(s.categories.map((c) => c.category)).toEqual(['Electricity', 'Cleaning', 'Water', 'Utilities']);
    expect(s.kpis.charges).toBe(250);
    expect(s.kpis.estimatedTax).toBe(70);
    expect(s.kpis.netProfit).toBe(380);
    expect(s.kpis.occupancy).toBeCloseTo(7 / 30);
    expect(s.taxPaid).toBe(20);
  });
  it('returns null for an unknown property and an empty statement for an empty period', () => {
    expect(propertyStatement(db(), 'nope', NOV)).toBeNull();
    const s = propertyStatement(db(), 'p1', { start: '2025-01-01', end: '2025-02-01' })!;
    expect(s.lines).toEqual([]);
    expect(s.kpis.adr).toBeNull();
  });
});

describe('utilityCostPerNight', () => {
  it('divides property utilities by booked nights, excluding portfolio-wide charges', () => {
    const [a, b] = utilityCostPerNight(db(), NOV);
    expect(a.byCategory).toEqual({ Utilities: 30, Electricity: 100, Water: 50 });
    expect(a.total).toBe(180);
    expect(a.bookedNights).toBe(7);
    expect(a.perNight).toBeCloseTo(180 / 7);
    expect(b.total).toBe(0);
    expect(b.perNight).toBe(0);
  });
  it('returns null per night when nothing was booked', () => {
    const d = { ...db(), bookings: [] };
    expect(utilityCostPerNight(d, NOV)[0].perNight).toBeNull();
  });
});

describe('completedMonths', () => {
  it('leaves out the current, unfinished month', () => {
    const months = completedMonths(db(), { start: '2026-10-01', end: '2026-12-16' }, '2026-12-15');
    expect(months.map((m) => m.start)).toEqual(['2026-10-01', '2026-11-01']);
  });
  it('keeps every month of a past period', () => {
    expect(completedMonths(db(), { start: '2025-01-01', end: '2026-01-01' }, '2026-12-15')).toHaveLength(12);
  });
});
