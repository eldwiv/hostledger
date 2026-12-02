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

/** Channels whose bookings are paid out by the platform, in one payout for the full total. "Referral (Agent)" (stored as 'other') counts as direct. */
export function isPlatformChannel(c: Channel): boolean {
  return c === 'airbnb' || c === 'booking';
}

/** Platform payouts are expected the day after check-in. */
export function payoutDateFor(checkIn: ISODate): ISODate {
  return addDays(checkIn, 1);
}

/**
 * A payment counts as received only once it's received and its date has come: an expected platform payout,
 * or any payment dated in the future, counts as expected until then.
 */
export const isReceivedPayment = (p: BookingPayment, today: ISODate) => p.status !== 'expected' && p.date <= today;

/** Amounts are in currency units (as booking totals always have been); round to cents to avoid float noise. */
export const round2 = (n: number) => Math.round(n * 100) / 100;

export function paymentsOf(b: Pick<Booking, 'payments'>): BookingPayment[] {
  return b.payments ?? [];
}

export const signedAmount = (p: BookingPayment) => (p.type === 'refund' ? -p.amount : p.amount);

/** Money received for the booking so far, net of refunds (expected and future-dated payments not included). */
export function paidSoFar(b: Pick<Booking, 'payments'>, today: ISODate): number {
  return round2(paymentsOf(b).filter((p) => isReceivedPayment(p, today)).reduce((s, p) => s + signedAmount(p), 0));
}

/** Payments still to come: expected platform payouts and payments dated in the future. */
export function pendingAmount(b: Pick<Booking, 'payments'>, today: ISODate): number {
  return round2(paymentsOf(b).filter((p) => !isReceivedPayment(p, today) && p.type !== 'refund').reduce((s, p) => s + p.amount, 0));
}

/** What the guest still owes beyond payments already received or on their way. A cancelled booking owes nothing more. */
export function balanceDue(b: Pick<Booking, 'payments' | 'amount' | 'status'>, today: ISODate): number {
  if (b.status === 'cancelled') return 0;
  return Math.max(0, round2(b.amount - paidSoFar(b, today) - pendingAmount(b, today)));
}

export type PaymentStatus = 'unpaid' | 'deposit' | 'payout' | 'paid';
export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  unpaid: 'Unpaid',
  deposit: 'Deposit paid',
  payout: 'Payout expected',
  paid: 'Paid in full',
};

export function paymentStatus(b: Pick<Booking, 'payments' | 'amount'>, today: ISODate): PaymentStatus {
  const paid = paidSoFar(b, today);
  if (b.amount <= 0 && paid <= 0) return 'paid';
  if (paid >= b.amount - 0.005) return 'paid';
  const pending = pendingAmount(b, today);
  if (pending > 0 && paid + pending >= b.amount - 0.005) return 'payout';
  return paid > 0 ? 'deposit' : 'unpaid';
}

/** Status wording: the fourth status reads "Payout expected" for platform bookings and "Payment expected" otherwise. */
export function paymentStatusLabel(b: Pick<Booking, 'payments' | 'amount' | 'channel'>, today: ISODate): string {
  const s = paymentStatus(b, today);
  return s === 'payout' && !isPlatformChannel(b.channel) ? 'Payment expected' : PAYMENT_STATUS_LABEL[s];
}

/**
 * Payments received in the range (by payment date), net of refunds, for all bookings (cancelled ones keep what was
 * paid). With `today`, payments dated after it aren't received yet.
 */
export function receivedInRange(bookings: Booking[], r: Range, propertyId?: string, today?: ISODate): number {
  let sum = 0;
  for (const b of bookings) {
    if (propertyId && b.propertyId !== propertyId) continue;
    for (const p of paymentsOf(b)) if (p.status !== 'expected' && (!today || p.date <= today) && p.date >= r.start && p.date < r.end) sum += signedAmount(p);
  }
  return round2(sum);
}

/** Payments received up to and including today, net of refunds. */
export function receivedToDate(bookings: Booking[], today: ISODate): number {
  let sum = 0;
  for (const b of bookings) for (const p of paymentsOf(b)) if (isReceivedPayment(p, today)) sum += signedAmount(p);
  return round2(sum);
}

/** Money still to come on confirmed bookings: balances owed plus expected and future-dated payments. */
export function expectedBalances(bookings: Booking[], today: ISODate, propertyId?: string): number {
  return round2(
    bookings
      .filter((b) => b.status === 'confirmed' && (!propertyId || b.propertyId === propertyId))
      .reduce((s, b) => s + balanceDue(b, today) + pendingAmount(b, today), 0),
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
 * counted as income before, so they get no payment. Direct stays still ahead are flagged for review. Legacy
 * fields (payoutReceived, paymentMethod, paymentRef) are left on the record untouched.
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
      // A direct stay still ahead: the owner confirms what the guest actually paid (Review migrated future bookings).
      ...(!platform && b.checkIn > today ? { needsReview: true } : {}),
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
    const bal = balanceDue(b, today);
    if (round2(p.amount) > bal) return { ok: false, error: `That is more than the balance due (${bal.toLocaleString('en')}).` };
  } else if (round2(p.amount) > paidSoFar(b, today)) return { ok: false, error: 'A refund cannot be more than what was paid.' };
  // Paying the whole total in one go is a Full payment.
  const type = p.type === 'balance' && paidSoFar(b, today) === 0 && pendingAmount(b, today) === 0 && round2(p.amount) === round2(b.amount) ? 'full' : p.type;
  const payment: BookingPayment = { id, type, amount: round2(p.amount), date: p.date, method: p.method, reference: p.reference.trim().toUpperCase() };
  return { ok: true, db: { ...db, bookings: db.bookings.map((x) => (x.id === bookingId ? { ...x, payments: [...paymentsOf(x), payment] } : x)) } };
}

/** Marks an expected platform payout as received on `date` (pre-filled with today in the UI; not in the future). */
export function markPayoutReceived(db: Db, bookingId: string, paymentId: string, date: ISODate, today: ISODate): PayResult {
  const b = db.bookings.find((x) => x.id === bookingId);
  const p = b && paymentsOf(b).find((x) => x.id === paymentId);
  if (!b || !p) return { ok: false, error: 'Payout not found.' };
  if (p.status !== 'expected') return { ok: false, error: 'Already received.' };
  if (!date) return { ok: false, error: 'Enter the date the payout arrived.' };
  if (date > today) return { ok: false, error: 'The date cannot be in the future.' };
  return {
    ok: true,
    db: {
      ...db,
      bookings: db.bookings.map((x) => (x.id === bookingId ? { ...x, payments: paymentsOf(x).map((y) => (y.id === paymentId ? { ...y, status: 'received' as const, date } : y)) } : x)),
    },
  };
}

export function removeBookingPayment(db: Db, bookingId: string, paymentId: string): PayResult {
  const b = db.bookings.find((x) => x.id === bookingId);
  if (!b || !paymentsOf(b).some((p) => p.id === paymentId)) return { ok: false, error: 'Payment not found.' };
  return { ok: true, db: { ...db, bookings: db.bookings.map((x) => (x.id === bookingId ? { ...x, payments: paymentsOf(x).filter((p) => p.id !== paymentId) } : x)) } };
}

/**
 * Gives every received payment (not refunds) a permanent receipt number, once. Every invoice that shows the
 * payment, including a reissued one, uses this same number.
 */
export function assignReceiptNumbers(db: Db, today: ISODate): Db {
  let next = db.settings.invoice.nextReceiptNumber;
  let changed = false;
  const bookings = db.bookings.map((b) => {
    if (!paymentsOf(b).some((p) => !p.receiptNumber && p.type !== 'refund' && isReceivedPayment(p, today))) return b;
    changed = true;
    return {
      ...b,
      payments: paymentsOf(b).map((p) =>
        !p.receiptNumber && p.type !== 'refund' && isReceivedPayment(p, today) ? { ...p, receiptNumber: `RCT-${String(next++).padStart(4, '0')}` } : p,
      ),
    };
  });
  return changed ? { ...db, bookings, settings: { ...db.settings, invoice: { ...db.settings.invoice, nextReceiptNumber: next } } } : db;
}

/**
 * Keeps invoices created from a booking in step with it:
 * - their payment list mirrors the booking's received deposits, balances, full payments and platform payouts,
 *   each with its permanent receipt number (expected or future-dated payments and refunds aren't shown yet);
 * - when the booking is cancelled: issued invoices are voided if there was a refund (the reason gives the refund
 *   amount and date) or if nothing was paid; closed as "Cancelled, deposit retained" if what was paid is kept;
 *   draft invoices are deleted.
 * Only invoices flagged fromBookingPayments are touched, so invoices made any other way (or before this
 * feature) never change. Void invoices are never changed again.
 */
export function syncBookingInvoices(db: Db, nowIso: string, today: ISODate): Db {
  let touched = false;
  const drop = new Set<string>();
  const invoices = db.invoices.map((inv) => {
    if (!inv.fromBookingPayments || inv.status === 'void' || !inv.bookingId) return inv;
    const issued = inv.status === 'issued';
    const b = db.bookings.find((x) => x.id === inv.bookingId);
    if (!b) return inv;
    if (!issued && b.status === 'cancelled') {
      drop.add(inv.id);
      return inv;
    }
    const d = minorDigits(inv.currency);
    const toMinor = (v: number) => Math.round(v * 10 ** d);
    const prev = new Map(inv.payments.map((p) => [p.id, p]));
    const mirrored: InvoicePayment[] = paymentsOf(b)
      .filter((p) => p.type !== 'refund' && isReceivedPayment(p, today))
      .map((p) => {
        const old = prev.get(p.id);
        return {
          id: p.id,
          receiptNumber: p.receiptNumber ?? old?.receiptNumber ?? '',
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
          if (!prev.has(p.id))
            history.push({ at: nowIso, type: 'payment', detail: `${p.label} ${formatMinor(p.amount, inv.currency)} received${p.receiptNumber ? ` (${p.receiptNumber})` : ''}, from the booking` });
        for (const p of inv.payments)
          if (!ids.has(p.id)) history.push({ at: nowIso, type: 'payment_removed', detail: `${p.receiptNumber || p.label} (${formatMinor(p.amount, inv.currency)}) removed on the booking` });
      }
      next = { ...next, payments: mirrored, history };
    }
    if (issued) {
      const refunds = paymentsOf(b).filter((p) => p.type === 'refund');
      const paid = paidSoFar(b, today);
      if (b.status === 'cancelled' && refunds.length) {
        const total = refunds.reduce((sum, p) => sum + p.amount, 0);
        const last = refunds[refunds.length - 1];
        const reason = `Booking cancelled. Refund of ${formatMinor(toMinor(total), inv.currency)} on ${formatDate(last.date)}.`;
        next = { ...next, status: 'void', voidReason: reason, closed: null, history: [...next.history, { at: nowIso, type: 'voided', detail: reason }] };
      } else if (b.status === 'cancelled' && paid > 0) {
        if (!next.closed) {
          const note = `Cancelled, deposit retained (${formatMinor(toMinor(paid), inv.currency)}). Nothing more is due.`;
          next = { ...next, closed: { note, at: nowIso }, history: [...next.history, { at: nowIso, type: 'closed', detail: note }] };
        }
      } else if (b.status === 'cancelled') {
        const reason = 'Booking cancelled. No payment was received.';
        next = { ...next, status: 'void', voidReason: reason, closed: null, history: [...next.history, { at: nowIso, type: 'voided', detail: reason }] };
      } else if (next.closed) {
        next = { ...next, closed: null, history: [...next.history, { at: nowIso, type: 'reopened', detail: 'Booking confirmed again; invoice reopened' }] };
      }
    }
    if (next !== inv) touched = true;
    return next;
  });
  if (!touched && drop.size === 0) return db;
  return { ...db, invoices: invoices.filter((i) => !drop.has(i.id)) };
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

/** Bookings whose migrated payment still needs the owner to confirm what was actually paid. */
export function bookingsToReview(db: Db): Booking[] {
  return db.bookings.filter((b) => paymentsOf(b).some((p) => p.needsReview));
}

/**
 * Records what the guest actually paid for a migrated future stay: replaces the migrated payment with a Full
 * payment (whole total), a Deposit (part), or nothing (0). The receipt number is kept if one was given.
 */
export function confirmMigratedPayment(db: Db, bookingId: string, amount: number, date: ISODate, today: ISODate): PayResult {
  const b = db.bookings.find((x) => x.id === bookingId);
  const mig = b && paymentsOf(b).find((p) => p.needsReview);
  if (!b || !mig) return { ok: false, error: 'Nothing to review for this booking.' };
  if (!Number.isFinite(amount) || amount < 0) return { ok: false, error: 'Enter 0 or more.' };
  if (round2(amount) > round2(b.amount)) return { ok: false, error: 'That is more than the total for the stay.' };
  if (amount > 0 && (!date || date > today)) return { ok: false, error: 'Enter the date it was received (not in the future).' };
  const rest = paymentsOf(b).filter((p) => p.id !== mig.id);
  const confirmed: BookingPayment[] =
    amount > 0
      ? [{ ...mig, type: round2(amount) === round2(b.amount) ? 'full' : 'deposit', amount: round2(amount), date, needsReview: undefined }]
      : [];
  const payments = [...rest, ...confirmed].map((p) => {
    return p.id === mig.id ? withoutReviewFlag(p) : p;
  });
  return { ok: true, db: { ...db, bookings: db.bookings.map((x) => (x.id === bookingId ? { ...x, payments } : x)) } };
}

function withoutReviewFlag(p: BookingPayment): BookingPayment {
  const clean = { ...p };
  delete clean.needsReview;
  return clean;
}

/** Dismisses the review list: remaining migrated payments are kept exactly as recorded. */
export function dismissMigrationReview(db: Db): Db {
  return {
    ...db,
    bookings: db.bookings.map((b) =>
      paymentsOf(b).some((p) => p.needsReview)
        ? {
            ...b,
            payments: paymentsOf(b).map((p) => {
              return p.needsReview ? withoutReviewFlag(p) : p;
            }),
          }
        : b,
    ),
  };
}
