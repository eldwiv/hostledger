import { overlapDays } from './dates';
import type { Booking, ISODate } from './types';

export interface StayLike {
  id?: string;
  propertyId: string;
  checkIn: ISODate;
  checkOut: ISODate;
  status?: Booking['status'];
}

/**
 * Confirmed bookings on the same property whose nights overlap the stay.
 * Ranges are [checkIn, checkOut), so a checkout and a check-in on the same day do not conflict.
 * A cancelled stay conflicts with nothing; a stay never conflicts with itself (same id).
 */
export function findConflicts(bookings: Booking[], stay: StayLike): Booking[] {
  if (stay.status === 'cancelled' || !stay.checkIn || !stay.checkOut || stay.checkOut <= stay.checkIn) return [];
  return bookings.filter(
    (b) =>
      b.status === 'confirmed' &&
      b.id !== stay.id &&
      b.propertyId === stay.propertyId &&
      overlapDays(b.checkIn, b.checkOut, stay.checkIn, stay.checkOut) > 0,
  );
}

/** Every pair of overlapping confirmed bookings, each pair once, ordered by check-in. */
export function allConflicts(bookings: Booking[]): [Booking, Booking][] {
  const confirmed = bookings.filter((b) => b.status === 'confirmed').sort((a, b) => (a.checkIn < b.checkIn ? -1 : a.checkIn > b.checkIn ? 1 : 0));
  const out: [Booking, Booking][] = [];
  for (let i = 0; i < confirmed.length; i++) {
    for (let j = i + 1; j < confirmed.length; j++) {
      const a = confirmed[i];
      const b = confirmed[j];
      if (b.checkIn >= a.checkOut) break; // sorted by check-in: no later booking can overlap `a`
      if (a.propertyId === b.propertyId && overlapDays(a.checkIn, a.checkOut, b.checkIn, b.checkOut) > 0) out.push([a, b]);
    }
  }
  return out;
}

/** Case-insensitive match on guest name or payment reference (spaces ignored in references). */
export function matchesBookingSearch(b: Booking, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (b.guestName.toLowerCase().includes(q)) return true;
  const needle = q.replace(/\s+/g, '');
  const refs = [b.paymentRef ?? '', ...(b.payments ?? []).map((p) => p.reference)];
  return refs.some((r) => {
    const ref = r.replace(/\s+/g, '').toLowerCase();
    return ref !== '' && ref.includes(needle);
  });
}

/**
 * First character of a guest's name, upper-cased, for avatar icons. Null when there is no name,
 * so callers can show a neutral icon instead of inventing an initial.
 */
export function guestInitial(name: string | null | undefined): string | null {
  const first = Array.from((name ?? '').trim())[0];
  return first ? first.toLocaleUpperCase() : null;
}
