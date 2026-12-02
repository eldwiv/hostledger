/**
 * Pure metric functions. No I/O, no Date.now(): `today` is always passed in.
 * Every ratio goes through safeDivide and returns null when the denominator is 0,
 * so the UI can render "-" instead of NaN or Infinity.
 */
import { addDays, addMonths, dayNum, maxDate, overlapDays, startOfMonth, startOfYear } from './dates';
import { expectedBalances, receivedInRange, receivedToDate } from './bookingPayments';
import { buckets, previousRange, type Interval, type Range } from './period';
import {
  TAX_CATEGORY,
  UTILITY_CATEGORIES,
  type Booking,
  type Charge,
  type Db,
  type ISODate,
  type Property,
  type Settings,
} from './types';

export function safeDivide(a: number, b: number): number | null {
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return null;
  const v = a / b;
  return Number.isFinite(v) ? v : null;
}

export function bookingNights(b: Pick<Booking, 'checkIn' | 'checkOut'>): number {
  return Math.max(0, dayNum(b.checkOut) - dayNum(b.checkIn));
}

const isConfirmed = (b: Booking) => b.status === 'confirmed';

/** Nights of a booking that fall inside the range. */
export function nightsInRange(b: Booking, r: Range): number {
  return overlapDays(b.checkIn, b.checkOut, r.start, r.end);
}

/** Booking income attributed to the range, spread evenly across the stay's nights. */
export function revenueInRange(b: Booking, r: Range): number {
  const total = bookingNights(b);
  if (total === 0) return b.checkIn >= r.start && b.checkIn < r.end ? b.amount : 0;
  return (b.amount * nightsInRange(b, r)) / total;
}

/** The window in which a property can be booked, intersected with the range. */
function availabilityWindow(p: Property, r: Range): Range {
  return { start: p.listedSince ? maxDate(r.start, p.listedSince) : r.start, end: r.end };
}

export function availableNights(properties: Property[], r: Range): number {
  return properties.reduce((sum, p) => {
    const w = availabilityWindow(p, r);
    return sum + Math.max(0, dayNum(w.end) - dayNum(w.start));
  }, 0);
}

/** Booked nights that fall inside each property's availability window (so occupancy cannot exceed 100%). */
export function bookedNights(bookings: Booking[], properties: Property[], r: Range): number {
  const byId = new Map(properties.map((p) => [p.id, p]));
  return bookings.filter(isConfirmed).reduce((sum, b) => {
    const p = byId.get(b.propertyId);
    if (!p) return sum;
    const w = availabilityWindow(p, r);
    return sum + overlapDays(b.checkIn, b.checkOut, w.start, w.end);
  }, 0);
}

export function grossRevenue(bookings: Booking[], r: Range): number {
  return bookings.filter(isConfirmed).reduce((s, b) => s + revenueInRange(b, r), 0);
}

const inRange = (d: ISODate, r: Range) => d >= r.start && d < r.end;

/** Operating charges incurred in the range. Tax payments are excluded (tax is estimated separately). */
export function operatingCharges(charges: Charge[], r: Range): number {
  return charges.filter((c) => c.category !== TAX_CATEGORY && inRange(c.date, r)).reduce((s, c) => s + c.amount, 0);
}

export function taxPayments(charges: Charge[], r: Range): number {
  return charges.filter((c) => c.category === TAX_CATEGORY && inRange(c.date, r)).reduce((s, c) => s + c.amount, 0);
}

/** Estimated tax. An estimate only: rate is user-set (default 0) and this is not tax advice. */
export function estimatedTax(revenue: number, charges: number, s: Pick<Settings, 'taxRate' | 'taxBasis'>): number {
  const rate = Number.isFinite(s.taxRate) ? Math.min(100, Math.max(0, s.taxRate)) / 100 : 0;
  const base = s.taxBasis === 'gross' ? revenue : revenue - charges;
  return Math.max(0, base) * rate;
}

export interface Kpis {
  grossRevenue: number;
  charges: number;
  estimatedTax: number;
  netProfit: number;
  bookedNights: number;
  availableNights: number;
  occupancy: number | null;
  adr: number | null;
  revpar: number | null;
  /** Payments received in the range (by payment date, net of refunds). */
  received: number;
  /** Estimated tax on what was received. */
  estimatedTaxOnReceived: number;
  /** Received − charges − estimated tax on received. */
  profitFromReceived: number;
  /** True when the range has any bookings, payments or charges at all. */
  hasActivity: boolean;
}

export interface Scope {
  propertyId?: string;
  /** When given, payments dated after today don't count as received yet. */
  today?: ISODate;
}

function scoped(db: Db, scope: Scope) {
  if (!scope.propertyId) return { properties: db.properties, bookings: db.bookings, charges: db.charges };
  return {
    properties: db.properties.filter((p) => p.id === scope.propertyId),
    bookings: db.bookings.filter((b) => b.propertyId === scope.propertyId),
    charges: db.charges.filter((c) => c.propertyId === scope.propertyId),
  };
}

export function computeKpis(db: Db, r: Range, scope: Scope = {}): Kpis {
  const { properties, bookings, charges } = scoped(db, scope);
  const revenue = grossRevenue(bookings, r);
  const chg = operatingCharges(charges, r);
  const tax = estimatedTax(revenue, chg, db.settings);
  const booked = bookedNights(bookings, properties, r);
  const available = availableNights(properties, r);
  const received = receivedInRange(bookings, r, undefined, scope.today);
  const taxOnReceived = estimatedTax(received, chg, db.settings);
  const hasActivity =
    bookings.some((b) => isConfirmed(b) && (nightsInRange(b, r) > 0 || inRange(b.checkIn, r))) ||
    bookings.some((b) => (b.payments ?? []).some((p) => inRange(p.date, r))) ||
    charges.some((c) => inRange(c.date, r));
  return {
    grossRevenue: revenue,
    charges: chg,
    estimatedTax: tax,
    netProfit: revenue - chg - tax,
    bookedNights: booked,
    availableNights: available,
    occupancy: safeDivide(booked, available),
    adr: safeDivide(revenue, booked),
    revpar: safeDivide(revenue, available),
    received,
    estimatedTaxOnReceived: taxOnReceived,
    profitFromReceived: received - chg - taxOnReceived,
    hasActivity,
  };
}

export interface Comparison {
  delta: number;
  /** Relative change; null when the previous value is 0. */
  pct: number | null;
}

/** Null means "No previous data". */
export function compare(current: number | null, previous: number | null, previousHasData: boolean): Comparison | null {
  if (!previousHasData || current === null || previous === null) return null;
  return { delta: current - previous, pct: safeDivide(current - previous, Math.abs(previous)) };
}

export function upcomingCheckIns(bookings: Booking[], today: ISODate, days = 30): Booking[] {
  const end = addDays(today, days);
  return bookings
    .filter((b) => isConfirmed(b) && b.checkIn >= today && b.checkIn < end)
    .sort((a, b) => (a.checkIn < b.checkIn ? -1 : a.checkIn > b.checkIn ? 1 : 0));
}

export function recentCheckIns(bookings: Booking[], today: ISODate, days = 30): Booking[] {
  const start = addDays(today, -days);
  return bookings.filter((b) => isConfirmed(b) && b.checkIn >= start && b.checkIn < today);
}

export interface CashPosition {
  /** Payments received up to today, net of refunds. */
  received: number;
  cashOnHand: number;
  /** Balances still owed on confirmed bookings. */
  expected: number;
  unpaidCharges: number;
  estimatedTaxDue: number;
  payables: number;
  overdue: number;
  overdueCount: number;
  projectedNet: number;
}

/** As of `today`; independent of the selected period. */
export function cashPosition(db: Db, today: ISODate): CashPosition {
  // Money actually received (booking payments, net of refunds) and what's still owed.
  const received = receivedToDate(db.bookings, today);
  const expected = expectedBalances(db.bookings, today);
  const paid = db.charges.filter((c) => c.paid).reduce((s, c) => s + c.amount, 0);
  const unpaid = db.charges.filter((c) => !c.paid);
  const unpaidCharges = unpaid.reduce((s, c) => s + c.amount, 0);
  const overdueList = unpaid.filter((c) => c.dueDate < today);
  const overdue = overdueList.reduce((s, c) => s + c.amount, 0);

  const ytd: Range = { start: startOfYear(today), end: addDays(today, 1) };
  const ytdRevenue = grossRevenue(db.bookings, ytd);
  const ytdCharges = operatingCharges(db.charges, ytd);
  const estimatedTaxDue = Math.max(0, estimatedTax(ytdRevenue, ytdCharges, db.settings) - taxPayments(db.charges, ytd));

  const cashOnHand = received - paid;
  const payables = unpaidCharges + estimatedTaxDue;
  return {
    received,
    cashOnHand,
    expected,
    unpaidCharges,
    estimatedTaxDue,
    payables,
    overdue,
    overdueCount: overdueList.length,
    projectedNet: cashOnHand + expected - payables,
  };
}

export interface SeriesPoint {
  start: ISODate;
  end: ISODate;
  revenue: number;
  charges: number;
  /** Operating result before tax: revenue - charges. */
  net: number;
  bookedNights: number;
  availableNights: number;
  occupancy: number | null;
  adr: number | null;
  revpar: number | null;
}

export function timeSeries(db: Db, r: Range, interval: Interval): SeriesPoint[] {
  return buckets(r, interval).map((b) => {
    const revenue = grossRevenue(db.bookings, b);
    const charges = operatingCharges(db.charges, b);
    const booked = bookedNights(db.bookings, db.properties, b);
    const available = availableNights(db.properties, b);
    return {
      start: b.start,
      end: b.end,
      revenue,
      charges,
      net: revenue - charges,
      bookedNights: booked,
      availableNights: available,
      occupancy: safeDivide(booked, available),
      adr: safeDivide(revenue, booked),
      revpar: safeDivide(revenue, available),
    };
  });
}

export interface CategoryTotal {
  category: string;
  amount: number;
  share: number | null;
}

export function chargesByCategory(charges: Charge[], r: Range): { total: number; categories: CategoryTotal[] } {
  const map = new Map<string, number>();
  for (const c of charges) {
    if (c.category === TAX_CATEGORY || !inRange(c.date, r)) continue;
    map.set(c.category, (map.get(c.category) ?? 0) + c.amount);
  }
  const total = [...map.values()].reduce((s, v) => s + v, 0);
  const categories = [...map.entries()]
    .map(([category, amount]) => ({ category, amount, share: safeDivide(amount, total) }))
    .sort((a, b) => b.amount - a.amount);
  return { total, categories };
}

export type CompareMetric = 'revenue' | 'netProfit' | 'occupancy';

export interface PropertyRow {
  id: string;
  name: string;
  revenue: number;
  netProfit: number;
  occupancy: number | null;
}

/** Properties ranked by the chosen metric (descending; null occupancy sorts last). */
/**
 * Properties ranked by the chosen metric. `profitFrom: 'received'` (the Dashboard) bases net profit on
 * payments received; the default ('booked') keeps the stay-based figure other pages use.
 */
export function propertyComparison(db: Db, r: Range, metric: CompareMetric, opts: { profitFrom?: 'booked' | 'received'; today?: ISODate } = {}): PropertyRow[] {
  const rows = db.properties.map((p) => {
    const k = computeKpis(db, r, { propertyId: p.id, today: opts.today });
    const netProfit = opts.profitFrom === 'received' ? k.profitFromReceived : k.netProfit;
    return { id: p.id, name: p.name, revenue: k.grossRevenue, netProfit, occupancy: k.occupancy };
  });
  const val = (row: PropertyRow) => (metric === 'occupancy' ? row.occupancy : row[metric]);
  return rows.sort((a, b) => {
    const va = val(a);
    const vb = val(b);
    if (va === null && vb === null) return a.name.localeCompare(b.name);
    if (va === null) return 1;
    if (vb === null) return -1;
    return vb - va || a.name.localeCompare(b.name);
  });
}

/** Convenience: KPIs for a range and the range before it. */
export function kpisWithPrevious(db: Db, r: Range, today?: ISODate) {
  const prevRange = previousRange(r);
  return { current: computeKpis(db, r, { today }), previous: computeKpis(db, prevRange, { today }), prevRange };
}


/**
 * Month buckets for "best/worst month" comparisons. The current calendar month is still in progress,
 * so it is left out. Months with no available nights are left out too.
 */
export function completedMonths(db: Db, r: Range, today: ISODate): SeriesPoint[] {
  const current = startOfMonth(today);
  return timeSeries(db, r, 'month').filter((m) => m.availableNights > 0 && !(m.start >= current && m.start < addMonths(current, 1)));
}

export interface UtilityRow {
  id: string;
  name: string;
  /** Totals per utility category (Utilities, Electricity, Water). */
  byCategory: Record<(typeof UTILITY_CATEGORIES)[number], number>;
  total: number;
  bookedNights: number;
  /** Utility cost per booked night; null when there are no booked nights. */
  perNight: number | null;
}

/** Utility charges assigned to each property in the range, divided by its booked nights. Portfolio-wide charges are excluded. */
export function utilityCostPerNight(db: Db, r: Range): UtilityRow[] {
  return db.properties.map((p) => {
    const byCategory = { Utilities: 0, Electricity: 0, Water: 0 };
    for (const c of db.charges) {
      if (c.propertyId !== p.id || !inRange(c.date, r)) continue;
      if ((UTILITY_CATEGORIES as readonly string[]).includes(c.category)) byCategory[c.category as keyof typeof byCategory] += c.amount;
    }
    const total = byCategory.Utilities + byCategory.Electricity + byCategory.Water;
    const nights = bookedNights(
      db.bookings.filter((b) => b.propertyId === p.id),
      [p],
      r,
    );
    return { id: p.id, name: p.name, byCategory, total, bookedNights: nights, perNight: safeDivide(total, nights) };
  });
}
