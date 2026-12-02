import { describe, expect, it } from 'vitest';
import {
  balanceDue,
  changeDueDate,
  displayStatus,
  invoiceSummary,
  invoiceTotal,
  isOverdue,
  issueInvoice,
  markDeliveryFailed,
  markSent,
  matchesInvoiceSearch,
  matchesStatusFilter,
  newDraft,
  recordPayment,
  removePayment,
  shareMessage,
  validateForIssue,
  voidInvoice,
  whatsappNumber,
  type Result,
} from './invoices';
import { formatMinor, formatMinorPlain, lineTotal, minorToInput, parseMoney } from './money';
import { emptyDb, type Db, type Invoice } from './types';

const T = '2026-12-01';
const AT = '2026-12-01T10:00:00Z';
const ok = (r: Result): Db => {
  if (!r.ok) throw new Error(r.error);
  return r.db;
};

function withDraft(over: Partial<Invoice> = {}): Db {
  const db = emptyDb();
  db.settings.invoice.businessName = 'Test Homes';
  const d = newDraft(db, 'i1', T, AT, 'l1');
  const inv: Invoice = {
    ...d,
    customer: { name: 'Jane Guest', email: 'jane@example.test', phone: '254700000000', address: '' },
    lines: [
      { id: 'l1', description: 'Stay, 3 nights', quantity: 3, unitPrice: 500000 },
      { id: 'l2', description: 'Cleaning', quantity: 1, unitPrice: 150050 },
    ],
    ...over,
  };
  return { ...db, invoices: [inv] };
}
const inv = (db: Db, id = 'i1') => db.invoices.find((i) => i.id === id)!;

describe('money', () => {
  it('parses input into minor units by currency', () => {
    expect(parseMoney('1,234.5', 'KES')).toBe(123450);
    expect(parseMoney('10', 'UGX')).toBe(10);
    expect(parseMoney('10.5', 'UGX')).toBeNull();
    expect(parseMoney('1.234', 'KES')).toBeNull();
    expect(parseMoney('-5', 'KES')).toBeNull();
    expect(parseMoney('abc', 'KES')).toBeNull();
    expect(minorToInput(123450, 'KES')).toBe('1234.50');
  });
  it('formats and multiplies exactly', () => {
    expect(formatMinor(123405, 'KES')).toBe('KES 1,234.05');
    expect(formatMinor(-5, 'USD')).toBe('-USD 0.05');
    expect(formatMinorPlain(12600000, 'KES')).toBe('126,000.00');
    expect(formatMinorPlain(-5, 'USD')).toBe('-0.05');
    expect(formatMinorPlain(1500, 'UGX')).toBe('1,500');
    expect(lineTotal(1.5, 333)).toBe(500); // 499.5 rounds half away from zero
    expect(lineTotal(0.1, 30)).toBe(3);
  });
});

describe('drafts and issuing', () => {
  it('computes totals in minor units', () => {
    expect(invoiceTotal(inv(withDraft()))).toBe(1650050);
  });
  it('blocks issuing with errors and lists them', () => {
    const db = withDraft({ customer: { name: '', email: '', phone: '', address: '' }, lines: [{ id: 'x', description: '', quantity: 0, unitPrice: -1 }], dueDate: '2026-11-01' });
    const v = validateForIssue(inv(db), db.invoices, T);
    expect(v.errors.map((e) => e.field)).toEqual(['customer-name', 'line-x-description', 'line-x-quantity', 'line-x-price', 'due-date']);
    expect(issueInvoice(db, 'i1', T, AT).ok).toBe(false);
  });
  it('warns without blocking', () => {
    const db = withDraft({ customer: { name: 'A', email: '', phone: '0712345678', address: '' } });
    const v = validateForIssue(inv(db), db.invoices, T);
    expect(v.errors).toEqual([]);
    expect(v.warnings.map((w) => w.field)).toEqual(['customer-phone']);
  });
  it('assigns numbers only on issue, freezes issuer, and skips numbers in use', () => {
    let db = withDraft();
    db.invoices.push({ ...inv(db), id: 'i2', number: 'INV-0001', status: 'void' });
    db = ok(issueInvoice(db, 'i1', T, AT));
    expect(inv(db).number).toBe('INV-0002');
    expect(inv(db).issuer).toEqual({ name: 'Test Homes', details: '' });
    expect(db.settings.invoice.nextNumber).toBe(3);
    expect(issueInvoice(db, 'i1', T, AT).ok).toBe(false); // already issued
  });
  it('flags a possible duplicate', () => {
    let db = ok(issueInvoice(withDraft(), 'i1', T, AT));
    db = { ...db, invoices: [...db.invoices, { ...inv(withDraft()), id: 'i3' }] };
    expect(validateForIssue(inv(db, 'i3'), db.invoices, T).warnings.some((w) => /duplicate of INV-0001/.test(w.message))).toBe(true);
  });
});

describe('payments, overdue and void', () => {
  const issued = () => ok(issueInvoice(withDraft({ dueDate: '2026-12-10' }), 'i1', T, AT));
  const pay = (db: Db, amount: number, id = 'p1', date = T) =>
    recordPayment(db, 'i1', { date, amount, method: 'mpesa', reference: 'abc 123', note: '' }, T, AT, id);

  it('records partial and full payments with receipt numbers', () => {
    let db = ok(pay(issued(), 650050));
    expect(displayStatus(inv(db), T)).toBe('partial');
    expect(balanceDue(inv(db))).toBe(1000000);
    expect(inv(db).payments[0]).toMatchObject({ receiptNumber: 'RCT-0001', reference: 'ABC 123' });
    db = ok(pay(db, 1000000, 'p2'));
    expect(displayStatus(inv(db), T)).toBe('paid');
    expect(inv(db).payments[1].receiptNumber).toBe('RCT-0002');
  });
  it('refuses overpayment, zero, future dates, drafts and void invoices', () => {
    expect(pay(issued(), 9999999).ok).toBe(false);
    expect(pay(issued(), 0).ok).toBe(false);
    expect(pay(issued(), 1, 'p', '2026-12-05').ok).toBe(false);
    expect(pay(withDraft(), 1).ok).toBe(false);
    const voided = ok(voidInvoice(issued(), 'i1', 'Wrong dates', AT));
    expect(pay(voided, 1).ok).toBe(false);
  });
  it('derives overdue from the due date and balance', () => {
    const db = issued();
    expect(isOverdue(inv(db), '2026-12-10')).toBe(false); // due today
    expect(isOverdue(inv(db), '2026-12-11')).toBe(true);
    expect(displayStatus(inv(db), '2026-12-11')).toBe('overdue');
    const paid = ok(pay(db, invoiceTotal(inv(db))));
    expect(isOverdue(inv(paid), '2026-12-11')).toBe(false);
    expect(isOverdue(inv(withDraft({ dueDate: '2026-01-01' })), T)).toBe(false); // drafts are never overdue
  });
  it('voids only with a reason and without payments', () => {
    expect(voidInvoice(issued(), 'i1', '  ', AT).ok).toBe(false);
    expect(voidInvoice(ok(pay(issued(), 100)), 'i1', 'x', AT).ok).toBe(false);
    const db = ok(voidInvoice(issued(), 'i1', 'Wrong dates', AT));
    expect(inv(db)).toMatchObject({ status: 'void', voidReason: 'Wrong dates' });
    expect(balanceDue(inv(db))).toBe(0);
    expect(inv(db).history.at(-1)).toMatchObject({ type: 'voided', detail: 'Wrong dates' });
  });
  it('removes a payment with a reason without reusing its receipt number', () => {
    let db = ok(pay(issued(), 100));
    expect(removePayment(db, 'i1', 'p1', '', AT).ok).toBe(false);
    db = ok(removePayment(db, 'i1', 'p1', 'Recorded twice', AT));
    expect(inv(db).payments).toEqual([]);
    db = ok(pay(db, 100, 'p2'));
    expect(inv(db).payments[0].receiptNumber).toBe('RCT-0002');
  });
  it('tracks delivery and due date changes in history', () => {
    let db = ok(markSent(issued(), 'i1', 'whatsapp', AT));
    expect(inv(db).delivery).toBe('sent');
    expect(markDeliveryFailed(db, 'i1', '', AT).ok).toBe(false);
    db = ok(markDeliveryFailed(db, 'i1', 'Email bounced', AT));
    expect(inv(db).delivery).toBe('failed');
    expect(markSent(withDraft(), 'i1', 'email', AT).ok).toBe(false);
    expect(changeDueDate(db, 'i1', '2026-11-01', 'x', AT).ok).toBe(false);
    db = ok(changeDueDate(db, 'i1', '2026-12-20', 'Guest asked', AT));
    expect(inv(db).history.map((h) => h.type)).toEqual(['created', 'issued', 'sent', 'delivery_failed', 'due_date_changed']);
  });
});

describe('list helpers', () => {
  it('searches number, customer and payment references', () => {
    let db = ok(issueInvoice(withDraft(), 'i1', T, AT));
    db = ok(recordPayment(db, 'i1', { date: T, amount: 100, method: 'mpesa', reference: 'SJK48XY', note: '' }, T, AT, 'p1'));
    const i = inv(db);
    for (const q of ['inv-0001', 'jane', 'sjk4 8xy', 'rct-0001', '254700']) expect(matchesInvoiceSearch(i, q)).toBe(true);
    expect(matchesInvoiceSearch(i, 'nobody')).toBe(false);
  });
  it('filters by status and summarises per currency', () => {
    let db = ok(issueInvoice(withDraft({ dueDate: '2026-11-20', issueDate: '2026-11-01' }), 'i1', T, AT));
    db = { ...db, invoices: [...db.invoices, { ...newDraft(db, 'd', T, AT, 'x') }] };
    const [a, d] = db.invoices;
    expect(matchesStatusFilter(a, 'overdue', T)).toBe(true);
    expect(matchesStatusFilter(a, 'open', T)).toBe(true);
    expect(matchesStatusFilter(d, 'open', T)).toBe(false);
    const s = invoiceSummary(db.invoices, T);
    expect(s.drafts).toBe(1);
    expect(s.byCurrency).toEqual([{ currency: 'KES', outstanding: 1650050, overdue: 1650050, paidRecently: 0, overdueCount: 1 }]);
  });
  it('builds share text and WhatsApp numbers', () => {
    const i = inv(ok(issueInvoice(withDraft({ paymentInstructions: 'Paybill 123' }), 'i1', T, AT)));
    const m = shareMessage(i);
    expect(m.subject).toBe('Invoice INV-0001 from Test Homes');
    expect(m.body).toContain('KES 16,500.50');
    expect(m.body).toContain('Paybill 123');
    expect(whatsappNumber('+254 700 000 000')).toBe('254700000000');
    expect(whatsappNumber('0700000000')).toBeNull();
  });
});
