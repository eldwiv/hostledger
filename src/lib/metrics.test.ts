import { describe, expect, it } from 'vitest';
import {
  availableNights,
  bookedNights,
  cashPosition,
  chargesByCategory,
  compare,
  computeKpis,
  estimatedTax,
  grossRevenue,
  propertyComparison,
  revenueInRange,
  safeDivide,
  timeSeries,
  upcomingCheckIns,
} from './metrics';
import { emptyDb, TAX_CATEGORY, type Booking, type Charge, type Db, type Property } from './types';

const prop = (id: string, listedSince: string | null = null): Property => ({
  id,
  name: `Property ${id}`,
  location: '',
  listedSince,
  source: 'manual',
});

let n = 0;
const booking = (o: Partial<Booking>): Booking => ({
  id: `b${++n}`,
  propertyId: 'p1',
  guestName: 'Guest',
  checkIn: '2026-01-01',
  checkOut: '2026-01-03',
  amount: 200,
  channel: 'direct',
  status: 'confirmed',
  payoutReceived: false,
  cleanerId: null,
  notes: '',
  source: 'manual',
  ...o,
});

const charge = (o: Partial<Charge>): Charge => ({
  id: `c${++n}`,
  propertyId: 'p1',
  category: 'Cleaning',
  description: '',
  amount: 50,
  date: '2026-01-05',
  dueDate: '2026-01-10',
  paid: false,
  recurringId: null,
  source: 'manual',
  ...o,
});

function db(partial: Partial<Db>): Db {
  const d = emptyDb();
  return { ...d, ...partial, settings: { ...d.settings, ...(partial.settings ?? {}) } };
}

const JAN = { start: '2026-01-01', end: '2026-02-01' };

describe('safeDivide', () => {
  it('returns null for zero, NaN and Infinity', () => {
    expect(safeDivide(1, 0)).toBeNull();
    expect(safeDivide(0, 0)).toBeNull();
    expect(safeDivide(NaN, 2)).toBeNull();
    expect(safeDivide(1, Infinity)).toBeNull();
    expect(safeDivide(Infinity, 1)).toBeNull();
    expect(safeDivide(3, 4)).toBe(0.75);
  });
});

describe('revenue and nights', () => {
  it('prorates a stay across the range boundary', () => {
    const b = booking({ checkIn: '2026-01-30', checkOut: '2026-02-03', amount: 400 });
    expect(revenueInRange(b, JAN)).toBe(200);
    expect(revenueInRange(b, { start: '2026-02-01', end: '2026-03-01' })).toBe(200);
  });

  it('ignores cancelled bookings', () => {
    const bs = [booking({ amount: 100 }), booking({ amount: 999, status: 'cancelled' })];
    expect(grossRevenue(bs, JAN)).toBe(100);
  });

  it('counts available nights from listedSince', () => {
    expect(availableNights([prop('p1'), prop('p2', '2026-01-22')], JAN)).toBe(31 + 10);
  });

  it('never lets booked nights exceed available nights', () => {
    const p = prop('p1', '2026-01-10');
    const b = booking({ checkIn: '2026-01-01', checkOut: '2026-01-15' });
    expect(bookedNights([b], [p], JAN)).toBe(5);
  });
});

describe('computeKpis', () => {
  it('computes normal values', () => {
    const d = db({
      properties: [prop('p1')],
      bookings: [
        booking({ checkIn: '2026-01-01', checkOut: '2026-01-11', amount: 1000 }),
        booking({ checkIn: '2026-01-20', checkOut: '2026-01-25', amount: 500 }),
      ],
      charges: [charge({ amount: 300 }), charge({ amount: 100, category: TAX_CATEGORY })],
      settings: { ...emptyDb().settings, taxRate: 10, taxBasis: 'gross' },
    });
    const k = computeKpis(d, JAN);
    expect(k.grossRevenue).toBe(1500);
    expect(k.charges).toBe(300); // tax payments are not operating charges
    expect(k.estimatedTax).toBe(150);
    expect(k.netProfit).toBe(1050);
    expect(k.bookedNights).toBe(15);
    expect(k.availableNights).toBe(31);
    expect(k.occupancy).toBeCloseTo(15 / 31);
    expect(k.adr).toBe(100);
    expect(k.revpar).toBeCloseTo(1500 / 31);
    expect(k.hasActivity).toBe(true);
  });

  it('handles zero bookings without NaN', () => {
    const k = computeKpis(db({ properties: [prop('p1')] }), JAN);
    expect(k.grossRevenue).toBe(0);
    expect(k.occupancy).toBe(0);
    expect(k.adr).toBeNull();
    expect(k.revpar).toBe(0);
    expect(k.hasActivity).toBe(false);
  });

  it('handles zero available nights (no properties) without NaN', () => {
    const k = computeKpis(db({ bookings: [booking({})] }), JAN);
    expect(k.availableNights).toBe(0);
    expect(k.occupancy).toBeNull();
    expect(k.revpar).toBeNull();
    expect(k.adr).toBeNull(); // no booked nights inside any availability window
    for (const v of Object.values(k)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
  });

  it('reports negative profit when charges exceed revenue', () => {
    const d = db({
      properties: [prop('p1')],
      bookings: [booking({ amount: 100 })],
      charges: [charge({ amount: 400 })],
      settings: { ...emptyDb().settings, taxRate: 20, taxBasis: 'profit' },
    });
    const k = computeKpis(d, JAN);
    expect(k.estimatedTax).toBe(0); // no tax on a loss with profit basis
    expect(k.netProfit).toBe(-300);
  });

  it('scopes to a single property', () => {
    const d = db({
      properties: [prop('p1'), prop('p2')],
      bookings: [booking({ amount: 100 }), booking({ propertyId: 'p2', amount: 300 })],
      charges: [charge({ propertyId: 'p2', amount: 50 }), charge({ propertyId: null, amount: 10 })],
    });
    const k = computeKpis(d, JAN, { propertyId: 'p2' });
    expect(k.grossRevenue).toBe(300);
    expect(k.charges).toBe(50);
    expect(k.availableNights).toBe(31);
  });
});

describe('estimatedTax', () => {
  it('defaults to zero at 0% and clamps the rate', () => {
    expect(estimatedTax(1000, 0, { taxRate: 0, taxBasis: 'gross' })).toBe(0);
    expect(estimatedTax(1000, 0, { taxRate: 150, taxBasis: 'gross' })).toBe(1000);
    expect(estimatedTax(1000, 0, { taxRate: NaN, taxBasis: 'gross' })).toBe(0);
    expect(estimatedTax(1000, 400, { taxRate: 10, taxBasis: 'profit' })).toBe(60);
  });
});

describe('compare', () => {
  it('returns null when there is no previous data', () => {
    expect(compare(10, 0, false)).toBeNull();
    expect(compare(10, null, true)).toBeNull();
  });
  it('returns delta and null pct when previous is zero', () => {
    expect(compare(10, 0, true)).toEqual({ delta: 10, pct: null });
    expect(compare(-50, -100, true)).toEqual({ delta: 50, pct: 0.5 });
  });
});

describe('cashPosition', () => {
  const today = '2026-03-15';
  const pay = (id: string, type: 'deposit' | 'balance' | 'platform' | 'refund', amount: number, date: string) => ({ id, type, amount, date, method: null, reference: '' });
  const d = db({
    properties: [prop('p1')],
    bookings: [
      booking({ checkIn: '2026-03-01', checkOut: '2026-03-05', amount: 400, payments: [pay('a1', 'deposit', 100, '2026-02-20'), pay('a2', 'balance', 300, '2026-03-01')] }),
      booking({ checkIn: '2026-03-20', checkOut: '2026-03-22', amount: 200, payments: [pay('b1', 'deposit', 50, '2026-03-10')] }), // owes 150
      booking({ checkIn: '2026-03-14', checkOut: '2026-03-18', amount: 300, payments: [] }), // owes 300
      booking({ checkIn: '2026-04-01', checkOut: '2026-04-03', amount: 999, status: 'cancelled', payments: [pay('c1', 'deposit', 90, '2026-03-02'), pay('c2', 'refund', 90, '2026-03-03')] }),
      booking({ checkIn: '2026-04-05', checkOut: '2026-04-07', amount: 500, status: 'cancelled', payments: [pay('d1', 'deposit', 120, '2026-03-04')] }), // deposit kept
    ],
    charges: [
      charge({ amount: 100, paid: true, date: '2026-03-02' }),
      charge({ amount: 50, paid: false, date: '2026-03-03', dueDate: '2026-03-10' }), // overdue
      charge({ amount: 70, paid: false, date: '2026-03-10', dueDate: '2026-03-30' }),
    ],
    settings: { ...emptyDb().settings, taxRate: 10, taxBasis: 'gross' },
  });

  it('uses payments received and balances still owed', () => {
    const c = cashPosition(d, today);
    // received: 100 + 300 + 50 + (90 - 90) + 120 = 570
    expect(c.received).toBe(570);
    expect(c.cashOnHand).toBe(570 - 100);
    // expected: 150 + 300 (cancelled bookings owe nothing)
    expect(c.expected).toBe(450);
    expect(c.unpaidCharges).toBe(120);
    expect(c.overdue).toBe(50);
    expect(c.overdueCount).toBe(1);
    // YTD tax on booked revenue (unchanged): 400 + 2 of 4 nights of the 300 stay (150) = 550 -> 55
    expect(c.estimatedTaxDue).toBeCloseTo(55);
    expect(c.payables).toBeCloseTo(120 + 55);
    expect(c.projectedNet).toBeCloseTo(470 + 450 - 175);
  });

  it('subtracts recorded tax payments from tax due, never below zero', () => {
    const withPaid = { ...d, charges: [...d.charges, charge({ category: TAX_CATEGORY, amount: 500, paid: true, date: '2026-02-01' })] };
    expect(cashPosition(withPaid, today).estimatedTaxDue).toBe(0);
  });

  it('is all zeros for an empty workspace', () => {
    const c = cashPosition(emptyDb(), today);
    expect(Object.values(c).every((v) => v === 0)).toBe(true);
  });

  it('computes received and profit from received for a period', () => {
    const k = computeKpis(d, { start: '2026-03-01', end: '2026-04-01' });
    expect(k.received).toBe(300 + 50 + 0 + 120); // payments dated in March, net of refunds
    expect(k.profitFromReceived).toBeCloseTo(470 - k.charges - 47);
  });
});

describe('upcomingCheckIns', () => {
  it('returns confirmed arrivals in the next 30 days, sorted', () => {
    const bs = [
      booking({ checkIn: '2026-03-20', checkOut: '2026-03-22' }),
      booking({ checkIn: '2026-03-16', checkOut: '2026-03-18' }),
      booking({ checkIn: '2026-04-20', checkOut: '2026-04-22' }),
      booking({ checkIn: '2026-03-17', checkOut: '2026-03-19', status: 'cancelled' }),
      booking({ checkIn: '2026-03-14', checkOut: '2026-03-19' }),
    ];
    expect(upcomingCheckIns(bs, '2026-03-15').map((b) => b.checkIn)).toEqual(['2026-03-16', '2026-03-20']);
  });
});

describe('timeSeries and breakdowns', () => {
  const d = db({
    properties: [prop('p1'), prop('p2')],
    bookings: [booking({ checkIn: '2026-01-31', checkOut: '2026-02-02', amount: 200 })],
    charges: [charge({ amount: 40, category: 'Cleaning' }), charge({ amount: 60, category: 'Utilities', propertyId: null })],
  });

  it('buckets by month with clipped edges', () => {
    const s = timeSeries(d, { start: '2026-01-02', end: '2026-03-01' }, 'month');
    expect(s.map((p) => p.start)).toEqual(['2026-01-02', '2026-02-01']);
    expect(s[0].revenue).toBe(100);
    expect(s[0].charges).toBe(100);
    expect(s[0].net).toBe(0);
    expect(s[1].availableNights).toBe(56);
  });

  it('returns null ratios for empty buckets', () => {
    const s = timeSeries(emptyDb(), JAN, 'day');
    expect(s).toHaveLength(31);
    expect(s[0].occupancy).toBeNull();
    expect(s[0].adr).toBeNull();
  });

  it('groups charges by category with shares', () => {
    const r = chargesByCategory(d.charges, JAN);
    expect(r.total).toBe(100);
    expect(r.categories[0]).toEqual({ category: 'Utilities', amount: 60, share: 0.6 });
    expect(chargesByCategory([], JAN)).toEqual({ total: 0, categories: [] });
  });

  it('ranks properties by metric', () => {
    const d2 = db({
      properties: [prop('p1'), prop('p2')],
      bookings: [booking({ amount: 100 }), booking({ propertyId: 'p2', amount: 50, checkOut: '2026-01-10' })],
      charges: [charge({ propertyId: 'p1', amount: 90 })],
    });
    expect(propertyComparison(d2, JAN, 'revenue').map((r) => r.id)).toEqual(['p1', 'p2']);
    expect(propertyComparison(d2, JAN, 'netProfit').map((r) => r.id)).toEqual(['p2', 'p1']);
    expect(propertyComparison(d2, JAN, 'occupancy').map((r) => r.id)).toEqual(['p2', 'p1']);
  });
});
