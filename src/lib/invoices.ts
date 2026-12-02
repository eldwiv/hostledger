/**
 * Invoice rules as pure functions. Lifecycle: draft -> issued -> (void). Issued invoices are locked:
 * corrections are a void (with reason) plus a new invoice. Payment status and overdue are derived,
 * never stored. Every change appends to the invoice's history.
 */
import { addDays, formatDate } from './dates';
import { lineTotal, formatMinor } from './money';
import { PAYMENT_METHOD_LABEL } from './labels';
import type { Db, DeliveryChannel, Invoice, InvoiceEvent, InvoicePayment, ISODate } from './types';

export type PaymentState = 'unpaid' | 'partial' | 'paid';

export function invoiceTotal(inv: Pick<Invoice, 'lines'>): number {
  return inv.lines.reduce((s, l) => s + lineTotal(l.quantity, l.unitPrice), 0);
}

export function amountPaid(inv: Pick<Invoice, 'payments'>): number {
  return inv.payments.reduce((s, p) => s + p.amount, 0);
}

export function balanceDue(inv: Invoice): number {
  // Void, or closed because the booking was cancelled and its deposit kept: nothing more is due.
  return inv.status === 'void' || inv.closed ? 0 : invoiceTotal(inv) - amountPaid(inv);
}

export function paymentState(inv: Invoice): PaymentState {
  const paid = amountPaid(inv);
  if (paid <= 0) return 'unpaid';
  return paid >= invoiceTotal(inv) ? 'paid' : 'partial';
}

/** Issued, not void, money still owed, and the due date has passed (due today is not overdue). */
export function isOverdue(inv: Invoice, today: ISODate): boolean {
  return inv.status === 'issued' && balanceDue(inv) > 0 && inv.dueDate < today;
}

export function daysOverdue(inv: Invoice, today: ISODate): number {
  if (!isOverdue(inv, today)) return 0;
  return Math.round((Date.parse(today) - Date.parse(inv.dueDate)) / 86_400_000);
}

/** One status label for lists and badges. */
export type DisplayStatus = 'draft' | 'void' | 'closed' | 'paid' | 'overdue' | 'partial' | 'unpaid';
export function displayStatus(inv: Invoice, today: ISODate): DisplayStatus {
  if (inv.status === 'draft') return 'draft';
  if (inv.status === 'void') return 'void';
  if (inv.closed) return 'closed';
  const ps = paymentState(inv);
  if (ps === 'paid') return 'paid';
  if (isOverdue(inv, today)) return 'overdue';
  return ps;
}

export const STATUS_LABEL: Record<DisplayStatus, string> = {
  draft: 'Draft',
  void: 'Void',
  closed: 'Cancelled, deposit retained',
  paid: 'Paid',
  overdue: 'Overdue',
  partial: 'Partially paid',
  unpaid: 'Unpaid',
};

export interface Check {
  field: string;
  message: string;
}

/** Errors block issuing; warnings are shown but don't block. */
export function validateForIssue(inv: Invoice, all: Invoice[], today: ISODate): { errors: Check[]; warnings: Check[] } {
  const errors: Check[] = [];
  const warnings: Check[] = [];
  if (inv.status !== 'draft') errors.push({ field: 'status', message: 'Only drafts can be issued.' });
  if (!inv.customer.name.trim()) errors.push({ field: 'customer-name', message: 'Add the customer name.' });
  if (inv.lines.length === 0) errors.push({ field: 'lines', message: 'Add at least one line item.' });
  inv.lines.forEach((l, i) => {
    if (!l.description.trim()) errors.push({ field: `line-${l.id}-description`, message: `Line ${i + 1}: add a description.` });
    if (!(l.quantity > 0) || Math.round(l.quantity * 100) !== l.quantity * 100)
      errors.push({ field: `line-${l.id}-quantity`, message: `Line ${i + 1}: quantity must be more than 0, with at most 2 decimals.` });
    if (!Number.isSafeInteger(l.unitPrice) || l.unitPrice < 0) errors.push({ field: `line-${l.id}-price`, message: `Line ${i + 1}: enter a valid unit price.` });
  });
  if (!inv.issueDate) errors.push({ field: 'issue-date', message: 'Set the issue date.' });
  if (!inv.dueDate) errors.push({ field: 'due-date', message: 'Set the due date.' });
  else if (inv.issueDate && inv.dueDate < inv.issueDate) errors.push({ field: 'due-date', message: 'The due date must be on or after the issue date.' });
  if (!inv.currency) errors.push({ field: 'currency', message: 'Set a currency.' });
  const total = invoiceTotal(inv);
  if (errors.length === 0 && total === 0) warnings.push({ field: 'lines', message: 'The total is zero.' });
  if (!inv.customer.email.trim() && !inv.customer.phone.trim())
    warnings.push({ field: 'customer-email', message: 'No email or phone: you can still download and send it yourself.' });
  if (inv.customer.phone.trim() && /^0/.test(inv.customer.phone.trim()))
    warnings.push({ field: 'customer-phone', message: 'Phone starts with 0: WhatsApp links need the country code (e.g. 254...).' });
  if (inv.issueDate && inv.issueDate > today) warnings.push({ field: 'issue-date', message: 'The issue date is in the future.' });
  const dup = all.find(
    (o) =>
      o.id !== inv.id &&
      o.status === 'issued' &&
      o.customer.name.trim().toLowerCase() === inv.customer.name.trim().toLowerCase() &&
      invoiceTotal(o) === total &&
      Math.abs(Date.parse(o.issueDate) - Date.parse(inv.issueDate)) <= 30 * 86_400_000,
  );
  if (dup) warnings.push({ field: 'customer-name', message: `Possible duplicate of ${dup.number} (same customer and total within 30 days).` });
  return { errors, warnings };
}

export function formatInvoiceNumber(prefix: string, n: number): string {
  return `${prefix}${String(n).padStart(4, '0')}`;
}

const log = (inv: Invoice, type: InvoiceEvent['type'], detail: string, at: string): Invoice => ({
  ...inv,
  history: [...inv.history, { at, type, detail }],
});

export type Result = { ok: true; db: Db } | { ok: false; error: string };

function replace(db: Db, inv: Invoice): Db {
  return { ...db, invoices: db.invoices.map((x) => (x.id === inv.id ? inv : x)) };
}
function find(db: Db, id: string): Invoice | undefined {
  return db.invoices.find((x) => x.id === id);
}

/** Assigns the next number, freezes business details, locks the content. */
export function issueInvoice(db: Db, id: string, today: ISODate, at: string): Result {
  const inv = find(db, id);
  if (!inv) return { ok: false, error: 'Invoice not found.' };
  const { errors } = validateForIssue(inv, db.invoices, today);
  if (errors.length) return { ok: false, error: errors[0].message };
  const s = db.settings.invoice;
  const used = new Set(db.invoices.map((x) => x.number).filter(Boolean));
  let n = s.nextNumber;
  while (used.has(formatInvoiceNumber(s.numberPrefix, n))) n++;
  const number = formatInvoiceNumber(s.numberPrefix, n);
  const issued: Invoice = log(
    {
      ...inv,
      status: 'issued',
      number,
      issuedAt: at,
      issuer: { name: s.businessName || db.settings.workspaceName, details: s.businessDetails },
    },
    'issued',
    `Issued as ${number}`,
    at,
  );
  return { ok: true, db: { ...replace(db, issued), settings: { ...db.settings, invoice: { ...s, nextNumber: n + 1 } } } };
}

export const CHANNEL_NAME: Record<DeliveryChannel, string> = {
  email: 'email app',
  whatsapp: 'WhatsApp',
  share: 'share sheet',
  download: 'downloaded PDF',
  other: 'another channel',
};

export function markSent(db: Db, id: string, channel: DeliveryChannel, at: string, note = ''): Result {
  const inv = find(db, id);
  if (!inv || inv.status !== 'issued') return { ok: false, error: 'Only issued invoices can be sent.' };
  return { ok: true, db: replace(db, log({ ...inv, delivery: 'sent' }, 'sent', `Sent via ${CHANNEL_NAME[channel]}${note ? `: ${note}` : ''}`, at)) };
}

export function markDeliveryFailed(db: Db, id: string, reason: string, at: string): Result {
  const inv = find(db, id);
  if (!inv || inv.status !== 'issued') return { ok: false, error: 'Only issued invoices can have a delivery failure.' };
  if (!reason.trim()) return { ok: false, error: 'Say what went wrong (e.g. email bounced).' };
  return { ok: true, db: replace(db, log({ ...inv, delivery: 'failed' }, 'delivery_failed', reason.trim(), at)) };
}

export interface PaymentInput {
  date: ISODate;
  amount: number;
  method: InvoicePayment['method'];
  reference: string;
  note: string;
}

/** Records a payment and assigns a receipt number. Overpayment is refused in this version. */
export function recordPayment(db: Db, id: string, p: PaymentInput, today: ISODate, at: string, paymentId: string): Result {
  const inv = find(db, id);
  if (!inv) return { ok: false, error: 'Invoice not found.' };
  if (inv.status !== 'issued') return { ok: false, error: inv.status === 'void' ? 'This invoice is void.' : 'Issue the invoice before recording payments.' };
  if (!Number.isSafeInteger(p.amount) || p.amount <= 0) return { ok: false, error: 'Enter an amount more than 0.' };
  const balance = balanceDue(inv);
  if (p.amount > balance) return { ok: false, error: `That is more than the balance due (${formatMinor(balance, inv.currency)}).` };
  if (!p.date) return { ok: false, error: 'Enter the payment date.' };
  if (p.date > today) return { ok: false, error: 'The payment date cannot be in the future.' };
  const s = db.settings.invoice;
  const receiptNumber = `RCT-${String(s.nextReceiptNumber).padStart(4, '0')}`;
  const payment: InvoicePayment = { id: paymentId, receiptNumber, ...p, reference: p.reference.trim().toUpperCase(), note: p.note.trim(), recordedAt: at };
  const updated = log(
    { ...inv, payments: [...inv.payments, payment] },
    'payment',
    `${formatMinor(p.amount, inv.currency)} received (${receiptNumber})`,
    at,
  );
  return { ok: true, db: { ...replace(db, updated), settings: { ...db.settings, invoice: { ...s, nextReceiptNumber: s.nextReceiptNumber + 1 } } } };
}

/** Removes a payment recorded in error. Its receipt number is not reused. */
export function removePayment(db: Db, id: string, paymentId: string, reason: string, at: string): Result {
  const inv = find(db, id);
  const pay = inv?.payments.find((x) => x.id === paymentId);
  if (!inv || !pay) return { ok: false, error: 'Payment not found.' };
  if (!reason.trim()) return { ok: false, error: 'Give a reason for removing the payment.' };
  const updated = log(
    { ...inv, payments: inv.payments.filter((x) => x.id !== paymentId) },
    'payment_removed',
    `${pay.receiptNumber} (${formatMinor(pay.amount, inv.currency)}) removed: ${reason.trim()}`,
    at,
  );
  return { ok: true, db: replace(db, updated) };
}

/** Voids an issued invoice. Refused while payments are recorded against it. */
export function voidInvoice(db: Db, id: string, reason: string, at: string): Result {
  const inv = find(db, id);
  if (!inv) return { ok: false, error: 'Invoice not found.' };
  if (inv.status !== 'issued') return { ok: false, error: inv.status === 'draft' ? 'Drafts can be deleted instead.' : 'Already void.' };
  if (!reason.trim()) return { ok: false, error: 'A reason is required to void an invoice.' };
  if (inv.payments.length) return { ok: false, error: 'This invoice has payments. Remove them (or refund the customer) before voiding.' };
  return { ok: true, db: replace(db, log({ ...inv, status: 'void', voidReason: reason.trim() }, 'voided', reason.trim(), at)) };
}

/** Due date can change after issue only with a logged reason. */
export function changeDueDate(db: Db, id: string, dueDate: ISODate, reason: string, at: string): Result {
  const inv = find(db, id);
  if (!inv || inv.status !== 'issued') return { ok: false, error: 'Only issued invoices.' };
  if (!dueDate || dueDate < inv.issueDate) return { ok: false, error: 'The due date must be on or after the issue date.' };
  if (!reason.trim()) return { ok: false, error: 'Give a reason for the change.' };
  return {
    ok: true,
    db: replace(db, log({ ...inv, dueDate }, 'due_date_changed', `${formatDate(inv.dueDate)} to ${formatDate(dueDate)}: ${reason.trim()}`, at)),
  };
}

/** A new, empty draft using workspace defaults. */
export function newDraft(db: Db, id: string, today: ISODate, at: string, lineId: string): Invoice {
  const s = db.settings.invoice;
  return {
    id,
    number: null,
    status: 'draft',
    customer: { name: '', email: '', phone: '', address: '' },
    issuer: null,
    currency: db.settings.currency,
    issueDate: today,
    dueDate: addDays(today, s.termsDays),
    lines: [{ id: lineId, description: '', quantity: 1, unitPrice: 0 }],
    notes: '',
    paymentInstructions: s.paymentInstructions,
    propertyId: null,
    bookingId: null,
    delivery: 'not_sent',
    payments: [],
    voidReason: null,
    history: [{ at, type: 'created', detail: 'Draft created' }],
    createdAt: at,
    issuedAt: null,
    source: 'manual',
  };
}

/** Search over invoice number, customer name/email/phone and payment references. Case- and space-insensitive. */
export function matchesInvoiceSearch(inv: Invoice, query: string): boolean {
  const q = query.trim().toLowerCase().replace(/\s+/g, '');
  if (!q) return true;
  const hay = [inv.number ?? '', inv.customer.name, inv.customer.email, inv.customer.phone, ...inv.payments.map((p) => p.reference), ...inv.payments.map((p) => p.receiptNumber)]
    .join('|')
    .toLowerCase()
    .replace(/\s+/g, '');
  return hay.includes(q);
}

export type StatusFilter = 'all' | 'draft' | 'open' | 'overdue' | 'partial' | 'paid' | 'void';
export function matchesStatusFilter(inv: Invoice, f: StatusFilter, today: ISODate): boolean {
  const s = displayStatus(inv, today);
  if (f === 'all') return true;
  if (f === 'open') return s === 'unpaid' || s === 'partial' || s === 'overdue';
  return s === f;
}

export interface InvoiceSummary {
  /** Totals per currency, since amounts in different currencies can't be added. */
  byCurrency: { currency: string; outstanding: number; overdue: number; paidRecently: number; overdueCount: number }[];
  drafts: number;
}

/** Outstanding and overdue balances, plus payments received in the last 30 days. */
export function invoiceSummary(invoices: Invoice[], today: ISODate): InvoiceSummary {
  const map = new Map<string, InvoiceSummary['byCurrency'][number]>();
  const get = (c: string) => {
    let v = map.get(c);
    if (!v) map.set(c, (v = { currency: c, outstanding: 0, overdue: 0, paidRecently: 0, overdueCount: 0 }));
    return v;
  };
  const since = addDays(today, -30);
  for (const inv of invoices) {
    if (inv.status !== 'issued') continue;
    const row = get(inv.currency);
    const bal = balanceDue(inv);
    row.outstanding += bal;
    if (isOverdue(inv, today)) {
      row.overdue += bal;
      row.overdueCount++;
    }
    row.paidRecently += inv.payments.filter((p) => p.date > since && p.date <= today).reduce((s, p) => s + p.amount, 0);
  }
  return { byCurrency: [...map.values()], drafts: invoices.filter((i) => i.status === 'draft').length };
}

export function paymentMethodLabel(m: InvoicePayment['method']): string {
  if (!m) return '';
  return m === 'other' ? 'Other' : PAYMENT_METHOD_LABEL[m];
}

/** Short message for email / WhatsApp. The PDF is attached by the user (there is no server). */
export function shareMessage(inv: Invoice): { subject: string; body: string } {
  const from = inv.issuer?.name || 'us';
  const bal = balanceDue(inv);
  const subject = `Invoice ${inv.number} from ${from}`;
  const lines = [
    `Hello ${inv.customer.name.trim() || 'there'},`,
    '',
    `Please find invoice ${inv.number} for ${formatMinor(invoiceTotal(inv), inv.currency)}${bal !== invoiceTotal(inv) ? ` (balance due ${formatMinor(bal, inv.currency)})` : ''}, due ${formatDate(inv.dueDate)}.`,
  ];
  if (inv.paymentInstructions.trim()) lines.push('', 'How to pay:', inv.paymentInstructions.trim());
  lines.push('', 'Thank you,', from);
  return { subject, body: lines.join('\n') };
}

/** wa.me needs digits only, including the country code. Returns null if the number is unusable. */
export function whatsappNumber(phone: string): string | null {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 8 || digits.startsWith('0')) return null;
  return digits;
}
