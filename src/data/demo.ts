import { addDays, addMonths, startOfMonth } from '../lib/dates';
import { isPlatformChannel, payoutDateFor } from '../lib/bookingPayments';
import type { Booking, BookingPayment, Channel, Charge, Cleaner, Db, ISODate, Property, RecurringCharge } from '../lib/types';

/**
 * Sample payments: platform bookings get one payout for the total the day after check-in (expected until then); direct stays get a 30% deposit two
 * weeks before check-in and the balance at check-in (once that date has passed); cancelled direct stays
 * keep their deposit. All labelled demo via the booking.
 */
function demoPayments(bookingId: string, channel: Channel, checkIn: ISODate, amount: number, today: ISODate, cancelled: boolean): BookingPayment[] {
  const at = (d: ISODate) => (d <= today ? d : today);
  if (isPlatformChannel(channel)) {
    if (cancelled) return [];
    const payoutOn = payoutDateFor(checkIn);
    return [{ id: `${bookingId}_p1`, type: 'platform', amount, date: payoutOn, method: 'platform', reference: '', status: payoutOn <= today ? 'received' : 'expected' }];
  }
  const deposit = Math.round((amount * 0.3) / 100) * 100;
  const out: BookingPayment[] = [{ id: `${bookingId}_p1`, type: 'deposit', amount: deposit, date: at(addDays(checkIn, -14)), method: 'mpesa', reference: '' }];
  if (!cancelled && checkIn <= today) out.push({ id: `${bookingId}_p2`, type: 'balance', amount: amount - deposit, date: checkIn, method: 'mpesa', reference: '' });
  return out;
}

/**
 * Sample data for exploring the app. Every record is tagged source: 'demo' and shown with a
 * "Demo" badge. None of it is synced from any channel; channel values are illustrative only.
 */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

export function buildDemoData(today: ISODate): Pick<Db, 'properties' | 'bookings' | 'charges' | 'recurring' | 'cleaners'> {
  const rand = rng(42);
  const start = addMonths(startOfMonth(today), -14);
  const properties: Property[] = [
    { id: 'demo_p1', name: 'Demo: Garden Studio', location: 'Sample location A', listedSince: start, source: 'demo' },
    { id: 'demo_p2', name: 'Demo: City 1-Bedroom', location: 'Sample location B', listedSince: start, source: 'demo' },
    { id: 'demo_p3', name: 'Demo: Family 2-Bedroom', location: 'Sample location C', listedSince: addMonths(start, 5), source: 'demo' },
  ];
  const cleaners: Cleaner[] = [
    { id: 'demo_c1', name: 'Demo cleaner A', phone: '', email: '', notes: 'Sample record', source: 'demo' },
    { id: 'demo_c2', name: 'Demo cleaner B', phone: '', email: '', notes: 'Sample record', source: 'demo' },
  ];
  const rates: Record<string, number> = { demo_p1: 4500, demo_p2: 6500, demo_p3: 11000 };
  const channels: Channel[] = ['airbnb', 'airbnb', 'booking', 'direct'];
  const bookings: Booking[] = [];
  let n = 0;
  const horizon = addDays(today, 50);
  for (const p of properties) {
    let d = addDays(p.listedSince ?? start, Math.floor(rand() * 4));
    while (d < horizon) {
      const nights = 1 + Math.floor(rand() * 5);
      const checkOut = addDays(d, nights);
      const cancelled = rand() < 0.05;
      const amount = Math.round((rates[p.id] * nights * (0.85 + rand() * 0.35)) / 100) * 100;
      const channel = channels[Math.floor(rand() * channels.length)];
      bookings.push({
        id: `demo_b${++n}`,
        propertyId: p.id,
        guestName: `Demo guest ${n}`,
        checkIn: d,
        checkOut,
        amount,
        channel,
        status: cancelled ? 'cancelled' : 'confirmed',
        payments: demoPayments(`demo_b${n}`, channel, d, amount, today, cancelled),
        cleanerId: rand() < 0.8 ? cleaners[Math.floor(rand() * 2)].id : null,
        notes: '',
        source: 'demo',
      });
      d = addDays(checkOut, Math.floor(rand() * 6));
    }
  }
  const charges: Charge[] = [];
  let c = 0;
  for (let i = 0; i < 26; i++) {
    const date = addDays(start, Math.floor(rand() * (14 * 30)));
    if (date > today) continue;
    const p = properties[Math.floor(rand() * properties.length)];
    const cat = ['Maintenance', 'Supplies', 'Cleaning', 'Electricity', 'Water', 'Other'][Math.floor(rand() * 6)];
    const dueDate = addDays(date, 14);
    charges.push({
      id: `demo_ch${++c}`,
      propertyId: p.id,
      category: cat,
      description: `Demo ${cat.toLowerCase()} expense`,
      amount: Math.round((1500 + rand() * 9000) / 100) * 100,
      date,
      dueDate,
      paid: dueDate < addDays(today, -20) || rand() < 0.5,
      recurringId: null,
      source: 'demo',
    });
  }
  const recurring: RecurringCharge[] = properties.flatMap((p, i) => [
    {
      id: `demo_r${i}a`,
      propertyId: p.id,
      category: 'Internet',
      description: 'Demo fibre internet',
      amount: 3500,
      frequency: 'monthly' as const,
      startDate: addDays(p.listedSince ?? start, 2),
      endDate: null,
      dueAfterDays: 7,
      active: true,
      skippedDates: [],
      source: 'demo' as const,
    },
    {
      id: `demo_r${i}b`,
      propertyId: p.id,
      category: 'Service charge',
      description: 'Demo building service charge',
      amount: 5000 + i * 2500,
      frequency: 'monthly' as const,
      startDate: addDays(p.listedSince ?? start, 4),
      endDate: null,
      dueAfterDays: 10,
      active: true,
      skippedDates: [],
      source: 'demo' as const,
    },
  ]);
  return { properties, bookings, charges, recurring, cleaners };
}
