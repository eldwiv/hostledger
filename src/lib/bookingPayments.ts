/**
 * Booking payments. The list of payments on a booking is the only stored record of money received;
 * paid so far, balance due and payment status are always derived from it.
 */
import { addDays, formatDate } from './dates';
import { invoiceTotal } from './invoices';
import { formatMinor, minorDigits } from './money';
import type { Range } from './period';
import type { Booking, BookingPayment, BookingPaymentType, Channel, Db, ISODate, Invoice, InvoicePayment, PaymentMethod } from './types';

export const PAYMENT_TYPE_LABEL: Record<BookingPaymentType, string> = {
  deposit: 'Deposit',
  balance: 'Balance',
  full: 'Full payment',
  platform: 'Platform payout',
  refund: 'Refund',
};

/** Channels whose bookings are paid out by the platform, in one payout for the full total. "Other" counts as direct. */
export function isPlatformChannel(c: Channel): boolean {
  return c === 'airbnb' || c === 'booking';
}

/** Platform payouts are expected the day after check-in. */
export function payoutDateFor(checkIn: ISODate): ISODate {
  return addDays(checkIn, 1);
}

/** An expected platform payout hasn't been received yet. */
export const isReceivedPayment = (p: BookingPayment) => p.status !== 'expected';

/** Amounts are in currency units (as booking totals always have been); round to cents to avoid float noise. */
export const round2 = (n: number) => Math.round(n * 100) / 100;

export function paymentsOf(b: Pick<Booking, 'payments'>): BookingPayment[] {
  return b.payments ?? [];
}

export const signedAmount = (p: BookingPayment) => (p.type === 'refund' ? -p.amount : p.amount);

/** Money received for the booking so far, net of refunds (expected payouts not included). */
export function paidSoFar(b: Pick<Booking, 'payments'>): number {
  return round2(paymentsOf(b).filter(isReceivedPayment).reduce((s, p) => s + signedAmount(p), 0));
}

/** Platform payouts still expected (not yet marked received). */
export function expectedPayout(b: Pick<Booking, 'payments'>): number {
  return round2(paymentsOf(b).filter((p) => !isReceivedPayment(p) && p.type !== 'refund').reduce((s, p) => s + p.amount, 0));
}

/** What the guest still owes (an expected platform payout isn't owed by the guest). A cancelled booking owes nothing more. */
export function balanceDue(b: Pick<Booking, 'payments' | 'amount' | 'status'>): number {
  if (b.status === 'cancelled') return 0;
  return Math.max(0, round2(b.amount - paidSoFar(b) - expectedPayout(b)));
}

export type PaymentStatus = 'unpaid' | 'deposit' | 'payout' | 'paid';
export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  unpaid: 'Unpaid',
  deposit: 'Deposit paid',
  payout: 'Payout expected',
  paid: 'Paid in full',
};

export function paymentStatus(b: Pick<Booking, 'payments' | 'amount'>): PaymentStatus {
  const paid = paidSoFar(b);
  if (b.amount <= 0 && paid <= 0) return 'paid';
  if (paid >= b.amount - 0.005) return 'paid';
  const pending = expectedPayout(b);
  if (pending > 0 && paid + pending >= b.amount - 0.005) return 'payout';
  return paid > 0 ? 'deposit' : 'unpaid';
}

/** Payments received in the range (by payment date), net of refunds, for all bookings (cancelled ones keep what was paid). */
export function receivedInRange(bookings: Booking[], r: Range, propertyId?: string): number {
  let sum = 0;
  for (const b of bookings) {
    if (propertyId && b.propertyId !== propertyId) continue;
    for (const p of paymentsOf(b)) if (isReceivedPayment(p) && p.date >= r.start && p.date < r.end) sum += signedAmount(p);
  }
  return round2(sum);
}

/** Payments received up to and including today, net of refunds. */
export function receivedToDate(bookings: Booking[], today: ISODate): number {
  let sum = 0;
  for (const b of bookings) for (const p of paymentsOf(b)) if (isReceivedPayment(p) && p.date <= today) sum += signedAmount(p);
  return round2(sum);
}

/** Money still to come on confirmed bookings: balances owed by guests plus platform payouts not yet received. */
export function expectedBalances(bookings: Booking[], propertyId?: string): number {
  return round2(
    bookings.filter((b) => b.status === 'confirmed' && (!propertyId || b.propertyId === propertyId)).reduce((s, b) => s + balanceDue(b) + expectedPayout(b), 0),
  );
}

/** Deposit pre-fill for a total, from the workspace's default %. Null when no default is set. */
export function defaultDeposit(total: number, percent: number | null): number | null {
  if (percent === null || !Number.isFinite(percent) || percent <= 0 || !Number.isFinite(total) || total <= 0) return null;
  return round2((total * Math.min(100, percent)) / 100);
}

/**
 * Gives every booking saved before payments existed one payment for its full total, dated at check-in:
 * a Platform payout for Airbnb/Booking.com (received if the stay has started or the old "payout received"
 * flag was set, otherwise expected), a Full payment for direct and other bookings. Cancelled bookings never
 * counted as income before, so they get no payment. Legacy fields (payoutReceived, paymentMethod,
 * paymentRef) are left on the record untouched.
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
      type: platform ? 'platform' : 'full',
      amount: round2(b.amount),
      date: b.checkIn,
      method: b.paymentMethod ?? (platform ? 'platform' : null),
      reference: b.paymentRef ?? '',
      migrated: true,
      ...(platform ? { status: b.payoutReceived || b.checkIn <= today ? ('received' as const) : ('expected' as const) } : {}),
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
  // Paying the whole total in one go is a Full payment.
  const type = p.type === 'balance' && paidSoFar(b) === 0 && expectedPayout(b) === 0 && round2(p.amount) === round2(b.amount) ? 'full' : p.type;
  const payment: BookingPayment = { id, type, amount: round2(p.amount), date: p.date, method: p.method, reference: p.reference.trim().toUpperCase() };
  return { ok: true, db: { ...db, bookings: db.bookings.map((x) => (x.id === bookingId ? { ...x, payments: [...paymentsOf(x), payment] } : x)) } };
}

/** Marks an expected platform payout as received today. */
export function markPayoutReceived(db: Db, bookingId: string, paymentId: string, today: ISODate): PayResult {
  const b = db.bookings.find((x) => x.id === bookingId);
  const p = b && paymentsOf(b).find((x) => x.id === paymentId);
  if (!b || !p) return { ok: false, error: 'Payout not found.' };
  if (isReceivedPayment(p)) return { ok: false, error: 'Already received.' };
  return {
    ok: true,
    db: {
      ...db,
      bookings: db.bookings.map((x) => (x.id === bookingId ? { ...x, payments: paymentsOf(x).map((y) => (y.id === paymentId ? { ...y, status: 'received' as const, date: today } : y)) } : x)),
    },
  };
}

export function removeBookingPayment(db: Db, bookingId: string, paymentId: string): PayResult {
  const b = db.bookings.find((x) => x.id === bookingId);
  if (!b || !paymentsOf(b).some((p) => p.id === paymentId)) return { ok: false, error: 'Payment not found.' };
  return { ok: true, db: { ...db, bookings: db.bookings.map((x) => (x.id === bookingId ? { ...x, payments: paymentsOf(x).filter((p) => p.id !== paymentId) } : x)) } };
}

/**
 * Keeps invoices created from a booking in step with it:
 * - their payment list mirrors the booking's received deposits, balances, full payments and platform payouts
 *   (expected payouts and refunds aren't invoice payments); receipt numbers are given when the invoice is issued
 *   and then kept;
 * - when the booking is cancelled with a refund, the issued invoice is voided, with the refund amount and date
 *   as the reason; when it is cancelled and what was paid is kept, the invoice is closed as
 *   "Cancelled, deposit retained" (not voided).
 * Only invoices flagged fromBookingPayments are touched, so invoices made any other way (or before this
 * feature) never change. Void invoices are never changed again.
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
    const toMinor = (v: number) => Math.round(v * 10 ** d);
    const prev = new Map(inv.payments.map((p) => [p.id, p]));
    const mirrored: InvoicePayment[] = paymentsOf(b)
      .filter((p) => p.type !== 'refund' && isReceivedPayment(p))
      .map((p) => {
        const old = prev.get(p.id);
        return {
          id: p.id,
          receiptNumber: old?.receiptNumber || (issued ? `RCT-${String(nextReceipt++).padStart(4, '0')}` : ''),
          date: p.date,
          amount: toMinor(p.amount),
          method: p.method,
          reference: p.reference,
          note: '',
          recordedAt: old?.recordedAt ?? nowIso,
          label: PAYMENT_TYPE_LABEL[p.type],
        };
      });
    let next: Invoice = inv;
    if (JSON.stringify(mirrored) !== JSON.stringify(inv.payments)) {
      const ids = new Set(mirrored.map((p) => p.id));
      const history = [...inv.history];
      if (issued) {
        for (const p of mirrored)
          if (!prev.get(p.id)?.receiptNumber)
            history.push({ at: nowIso, type: 'payment', detail: `${p.label} ${formatMinor(p.amount, inv.currency)} received (${p.receiptNumber}), from the booking` });
        for (const p of inv.payments)
          if (!ids.has(p.id)) history.push({ at: nowIso, type: 'payment_removed', detail: `${p.receiptNumber || p.label} (${formatMinor(p.amount, inv.currency)}) removed on the booking` });
      }
      next = { ...next, payments: mirrored, history };
    }
    if (issued) {
      const refunds = paymentsOf(b).filter((p) => p.type === 'refund');
      if (b.status === 'cancelled' && refunds.length) {
        const total = refunds.reduce((sum, p) => sum + p.amount, 0);
        const last = refunds[refunds.length - 1];
        const reason = `Booking cancelled. Refund of ${formatMinor(toMinor(total), inv.currency)} on ${formatDate(last.date)}.`;
        next = { ...next, status: 'void', voidReason: reason, closed: null, history: [...next.history, { at: nowIso, type: 'voided', detail: reason }] };
      } else if (b.status === 'cancelled' && paidSoFar(b) > 0) {
        if (!next.closed) {
          const note = `Cancelled, deposit retained (${formatMinor(toMinor(paidSoFar(b)), inv.currency)}). Nothing more is due.`;
          next = { ...next, closed: { note, at: nowIso }, history: [...next.history, { at: nowIso, type: 'closed', detail: note }] };
        }
      } else if (next.closed) {
        next = { ...next, closed: null, history: [...next.history, { at: nowIso, type: 'reopened', detail: 'Booking confirmed again; invoice reopened' }] };
      }
    }
    if (next !== inv) touched = true;
    return next;
  });
  if (!touched) return db;
  return { ...db, invoices, settings: { ...db.settings, invoice: { ...db.settings.invoice, nextReceiptNumber: nextReceipt } } };
}

/** The booking's total no longer matches its issued invoice (issued totals stay fixed). */
export function invoiceTotalMismatch(inv: Invoice, b: Pick<Booking, 'id' | 'amount'>): boolean {
  if (!inv.fromBookingPayments || inv.status !== 'issued' || inv.bookingId !== b.id) return false;
  return Math.round(b.amount * 10 ** minorDigits(inv.currency)) !== invoiceTotal(inv);
}

/** Issued invoices made from this booking whose total no longer matches it. */
export function mismatchedInvoices(db: Db, b: Pick<Booking, 'id' | 'amount'>): Invoice[] {
  return db.invoices.filter((inv) => invoiceTotalMismatch(inv, b));
}

/** Voids an invoice whose booking total changed, so a new one can be issued from the booking. */
export function voidForReissue(db: Db, invoiceId: string, b: Pick<Booking, 'amount'>, nowIso: string): PayResult {
  const inv = db.invoices.find((x) => x.id === invoiceId);
  if (!inv || inv.status !== 'issued') return { ok: false, error: 'Only issued invoices can be reissued.' };
  const reason = `Reissued: booking total changed from ${formatMinor(invoiceTotal(inv), inv.currency)} to ${formatMinor(Math.round(b.amount * 10 ** minorDigits(inv.currency)), inv.currency)}.`;
  return {
    ok: true,
    db: { ...db, invoices: db.invoices.map((x) => (x.id === invoiceId ? { ...x, status: 'void', voidReason: reason, history: [...x.history, { at: nowIso, type: 'voided', detail: reason }] } : x)) },
  };
}
