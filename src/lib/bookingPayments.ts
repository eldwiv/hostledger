/**
 * Booking payments. The list of payments on a booking is the only stored record of money received;
 * paid so far, balance due and payment status are always derived from it.
 */
import { formatMinor, minorDigits } from './money';
import type { Range } from './period';
import type { Booking, BookingPayment, BookingPaymentType, Channel, Db, ISODate, Invoice, InvoicePayment, PaymentMethod } from './types';

export const PAYMENT_TYPE_LABEL: Record<BookingPaymentType, string> = {
  deposit: 'Deposit',
  balance: 'Balance',
  platform: 'Platform payout',
  refund: 'Refund',
};

/** Channels whose bookings are paid out by the platform, in one payout for the full total. */
export function isPlatformChannel(c: Channel): boolean {
  return c === 'airbnb' || c === 'booking';
}

/** Amounts are in currency units (as booking totals always have been); round to cents to avoid float noise. */
export const round2 = (n: number) => Math.round(n * 100) / 100;

export function paymentsOf(b: Pick<Booking, 'payments'>): BookingPayment[] {
  return b.payments ?? [];
}

export const signedAmount = (p: BookingPayment) => (p.type === 'refund' ? -p.amount : p.amount);

/** Money received for the booking so far, net of refunds. */
export function paidSoFar(b: Pick<Booking, 'payments'>): number {
  return round2(paymentsOf(b).reduce((s, p) => s + signedAmount(p), 0));
}

/** What the guest still owes. A cancelled booking owes nothing more. */
export function balanceDue(b: Pick<Booking, 'payments' | 'amount' | 'status'>): number {
  if (b.status === 'cancelled') return 0;
  return Math.max(0, round2(b.amount - paidSoFar(b)));
}

export type PaymentStatus = 'unpaid' | 'deposit' | 'paid';
export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = { unpaid: 'Unpaid', deposit: 'Deposit paid', paid: 'Paid in full' };

export function paymentStatus(b: Pick<Booking, 'payments' | 'amount'>): PaymentStatus {
  const paid = paidSoFar(b);
  if (paid <= 0) return b.amount <= 0 ? 'paid' : 'unpaid';
  return paid >= b.amount - 0.005 ? 'paid' : 'deposit';
}

/** Payments received in the range (by payment date), net of refunds, for all bookings (cancelled ones keep what was paid). */
export function receivedInRange(bookings: Booking[], r: Range, propertyId?: string): number {
  let sum = 0;
  for (const b of bookings) {
    if (propertyId && b.propertyId !== propertyId) continue;
    for (const p of paymentsOf(b)) if (p.date >= r.start && p.date < r.end) sum += signedAmount(p);
  }
  return round2(sum);
}

/** Payments received up to and including today, net of refunds. */
export function receivedToDate(bookings: Booking[], today: ISODate): number {
  let sum = 0;
  for (const b of bookings) for (const p of paymentsOf(b)) if (p.date <= today) sum += signedAmount(p);
  return round2(sum);
}

/** Balances still owed on confirmed bookings. */
export function expectedBalances(bookings: Booking[], propertyId?: string): number {
  return round2(bookings.filter((b) => b.status === 'confirmed' && (!propertyId || b.propertyId === propertyId)).reduce((s, b) => s + balanceDue(b), 0));
}

/** Deposit pre-fill for a total, from the workspace's default %. Null when no default is set. */
export function defaultDeposit(total: number, percent: number | null): number | null {
  if (percent === null || !Number.isFinite(percent) || percent <= 0 || !Number.isFinite(total) || total <= 0) return null;
  return round2((total * Math.min(100, percent)) / 100);
}

/**
 * Gives every booking saved before payments existed one payment for its full total (Platform payout
 * for Airbnb/Booking.com, Balance otherwise), dated at check-in, or today if check-in is still ahead.
 * Cancelled bookings never counted as income before, so they get no payment. The legacy fields
 * (payoutReceived, paymentMethod, paymentRef) are left on the record untouched.
 */
export function migratePayments(db: Db, today: ISODate): { db: Db; changed: number } {
  let changed = 0;
  const bookings = db.bookings.map((b) => {
    if (Array.isArray(b.payments)) return b;
    changed++;
    if (b.status === 'cancelled' || !(b.amount > 0)) return { ...b, payments: [] };
    const platform = isPlatformChannel(b.channel);
    const payment: BookingPayment = {
      id: `pay_mig_${b.id}`,
      type: platform ? 'platform' : 'balance',
      amount: round2(b.amount),
      date: b.checkIn <= today ? b.checkIn : today,
      method: b.paymentMethod ?? (platform ? 'platform' : null),
      reference: b.paymentRef ?? '',
      migrated: true,
    };
    return { ...b, payments: [payment] };
  });
  return changed ? { db: { ...db, bookings }, changed } : { db, changed };
}

export interface PaymentInput {
  type: BookingPaymentType;
  amount: number;
  date: ISODate;
  method: PaymentMethod | null;
  reference: string;
}

export type PayResult = { ok: true; db: Db } | { ok: false; error: string };

/** Adds a payment to a booking. Non-refund payments can't exceed the balance due. */
export function addBookingPayment(db: Db, bookingId: string, p: PaymentInput, today: ISODate, id: string): PayResult {
  const b = db.bookings.find((x) => x.id === bookingId);
  if (!b) return { ok: false, error: 'Booking not found.' };
  if (!Number.isFinite(p.amount) || p.amount <= 0) return { ok: false, error: 'Enter an amount more than 0.' };
  if (!p.date) return { ok: false, error: 'Enter the payment date.' };
  if (p.date > today) return { ok: false, error: 'The payment date cannot be in the future.' };
  if (p.type !== 'refund') {
    if (b.status === 'cancelled') return { ok: false, error: 'This booking is cancelled.' };
    const bal = balanceDue(b);
    if (round2(p.amount) > bal) return { ok: false, error: `That is more than the balance due (${bal.toLocaleString('en')}).` };
  } else if (round2(p.amount) > paidSoFar(b)) return { ok: false, error: 'A refund cannot be more than what was paid.' };
  const payment: BookingPayment = { id, type: p.type, amount: round2(p.amount), date: p.date, method: p.method, reference: p.reference.trim().toUpperCase() };
  return { ok: true, db: { ...db, bookings: db.bookings.map((x) => (x.id === bookingId ? { ...x, payments: [...paymentsOf(x), payment] } : x)) } };
}

export function removeBookingPayment(db: Db, bookingId: string, paymentId: string): PayResult {
  const b = db.bookings.find((x) => x.id === bookingId);
  if (!b || !paymentsOf(b).some((p) => p.id === paymentId)) return { ok: false, error: 'Payment not found.' };
  return { ok: true, db: { ...db, bookings: db.bookings.map((x) => (x.id === bookingId ? { ...x, payments: paymentsOf(x).filter((p) => p.id !== paymentId) } : x)) } };
}

/**
 * Keeps invoices created from a booking in step with its payments: their payment list mirrors the
 * booking's deposits, balances and platform payouts (refunds aren't invoice payments). Each mirrored
 * payment keeps its receipt number once given one (receipt numbers are given when the invoice is issued).
 * Only invoices flagged fromBookingPayments (not void) are touched, so invoices made any other way
 * (or before this feature) never change.
 */
export function syncBookingInvoices(db: Db, nowIso: string): Db {
  let nextReceipt = db.settings.invoice.nextReceiptNumber;
  let touched = false;
  const invoices = db.invoices.map((inv) => {
    // Drafts show the booking's payments in their preview; only issued invoices get receipt numbers.
    if (!inv.fromBookingPayments || inv.status === 'void' || !inv.bookingId) return inv;
    const issued = inv.status === 'issued';
    const b = db.bookings.find((x) => x.id === inv.bookingId);
    if (!b) return inv;
    const d = minorDigits(inv.currency);
    const prev = new Map(inv.payments.map((p) => [p.id, p]));
    const mirrored: InvoicePayment[] = paymentsOf(b)
      .filter((p) => p.type !== 'refund')
      .map((p) => {
        const old = prev.get(p.id);
        return {
          id: p.id,
          receiptNumber: old?.receiptNumber || (issued ? `RCT-${String(nextReceipt++).padStart(4, '0')}` : ''),
          date: p.date,
          amount: Math.round(p.amount * 10 ** d),
          method: p.method,
          reference: p.reference,
          note: '',
          recordedAt: old?.recordedAt ?? nowIso,
          label: PAYMENT_TYPE_LABEL[p.type],
        };
      });
    if (JSON.stringify(mirrored) === JSON.stringify(inv.payments)) return inv;
    touched = true;
    const ids = new Set(mirrored.map((p) => p.id));
    const history = [...inv.history];
    if (issued) {
      for (const p of mirrored)
        if (!prev.get(p.id)?.receiptNumber)
          history.push({ at: nowIso, type: 'payment', detail: `${p.label} ${formatMinor(p.amount, inv.currency)} received (${p.receiptNumber}), from the booking` });
      for (const p of inv.payments)
        if (!ids.has(p.id)) history.push({ at: nowIso, type: 'payment_removed', detail: `${p.receiptNumber || p.label} (${formatMinor(p.amount, inv.currency)}) removed on the booking` });
    }
    return { ...inv, payments: mirrored, history } satisfies Invoice;
  });
  if (!touched) return db;
  return { ...db, invoices, settings: { ...db.settings, invoice: { ...db.settings.invoice, nextReceiptNumber: nextReceipt } } };
}
