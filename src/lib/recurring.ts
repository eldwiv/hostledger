import { addDays, addMonths, parts } from './dates';
import type { Charge, ISODate, RecurringCharge } from './types';

const STEP: Record<RecurringCharge['frequency'], number> = { monthly: 1, quarterly: 3, yearly: 12 };

/** Occurrence dates of a recurring charge from its start up to and including `upTo`. */
export function occurrences(t: RecurringCharge, upTo: ISODate): ISODate[] {
  const out: ISODate[] = [];
  const anchor = parts(t.startDate).d;
  for (let i = 0; i < 1200; i++) {
    const d = addMonths(t.startDate, i * STEP[t.frequency], anchor);
    if (d > upTo || (t.endDate && d > t.endDate)) break;
    out.push(d);
  }
  return out;
}

export function recurringChargeId(templateId: string, date: ISODate): string {
  return `rec_${templateId}_${date}`;
}

/** Charges that should exist for active templates up to `upTo` but don't yet. */
export function missingRecurringCharges(templates: RecurringCharge[], existing: Charge[], upTo: ISODate): Charge[] {
  const have = new Set(existing.map((c) => c.id));
  const out: Charge[] = [];
  for (const t of templates) {
    if (!t.active) continue;
    for (const date of occurrences(t, upTo)) {
      const id = recurringChargeId(t.id, date);
      if (have.has(id) || t.skippedDates.includes(date)) continue;
      out.push({
        id,
        propertyId: t.propertyId,
        category: t.category,
        description: t.description,
        amount: t.amount,
        date,
        dueDate: addDays(date, t.dueAfterDays),
        paid: false,
        recurringId: t.id,
        source: t.source,
      });
    }
  }
  return out;
}

/** Next occurrence on or after `from`, or null if the template has ended. */
export function nextOccurrence(t: RecurringCharge, from: ISODate): ISODate | null {
  const anchor = parts(t.startDate).d;
  for (let i = 0; i < 1200; i++) {
    const d = addMonths(t.startDate, i * STEP[t.frequency], anchor);
    if (t.endDate && d > t.endDate) return null;
    if (d >= from) return d;
  }
  return null;
}
