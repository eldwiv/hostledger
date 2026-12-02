import { addDays } from './dates';
import { chargesByCategory, computeKpis, nightsInRange, revenueInRange, taxPayments, type CategoryTotal, type Kpis } from './metrics';
import type { Range } from './period';
import type { Booking, Charge, Db, Property } from './types';

export interface StatementLine {
  booking: Booking;
  /** Nights of the stay that fall inside the statement period. */
  nights: number;
  /** Booking income attributed to the period (spread per night). */
  revenue: number;
  /** True when part of the stay is outside the period. */
  partial: boolean;
}

export interface Statement {
  property: Property;
  range: Range;
  /** Inclusive last day, for display. */
  lastDay: string;
  lines: StatementLine[];
  categories: CategoryTotal[];
  charges: Charge[];
  taxPaid: number;
  kpis: Kpis;
}

/** Everything a per-property statement shows, for one property and period. Pure. */
export function propertyStatement(db: Db, propertyId: string, range: Range, today?: string): Statement | null {
  const property = db.properties.find((p) => p.id === propertyId);
  if (!property) return null;
  const lines = db.bookings
    .filter((b) => b.propertyId === propertyId && b.status === 'confirmed')
    .map((b) => {
      const nights = nightsInRange(b, range);
      const total = Math.max(0, (Date.parse(b.checkOut) - Date.parse(b.checkIn)) / 86_400_000);
      return { booking: b, nights, revenue: revenueInRange(b, range), partial: nights < total };
    })
    .filter((l) => l.nights > 0 || l.revenue > 0)
    .sort((a, b) => (a.booking.checkIn < b.booking.checkIn ? -1 : 1));
  const propCharges = db.charges.filter((c) => c.propertyId === propertyId);
  return {
    property,
    range,
    lastDay: addDays(range.end, -1),
    lines,
    categories: chargesByCategory(propCharges, range).categories,
    charges: propCharges.filter((c) => c.date >= range.start && c.date < range.end).sort((a, b) => (a.date < b.date ? -1 : 1)),
    taxPaid: taxPayments(propCharges, range),
    kpis: computeKpis(db, range, { propertyId, today }),
  };
}
