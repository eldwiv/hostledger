import { describe, expect, it } from 'vitest';
import {
  addBookingPayment,
  assignReceiptNumbers,
  bookingsToReview,
  confirmMigratedPayment,
  dismissMigrationReview,
  paymentStatusLabel,
  pendingAmount,
  invoiceTotalMismatch,
  markPayoutReceived,
  mismatchedInvoices,
  payoutDateFor,
  voidForReissue,
  balanceDue,
  defaultDeposit,
  expectedBalances,
  migratePayments,
  paidSoFar,
  paymentStatus,
  receivedInRange,
  removeBookingPayment,
  syncBookingInvoices,
} from './bookingPayments';
import { matchesBookingSearch } from './bookings';
import { balanceDue as invBalance, displayStatus, newDraft } from './invoices';
import { emptyDb, type Booking, type BookingPayment, type Db, type Invoice } from './types';

const T = '2026-12-02';
const pay = (id: string, type: BookingPayment['type'], amount: number, date = '2026-11-20', reference = ''): BookingPayment => ({ id, type, amount, date, method: 'mpesa', reference });
const bk = (o: Partial<Booking>): Booking => ({
  id: 'b1',
  propertyId: 'p1',
  guestName: 'G',
  checkIn: '2026-12-10',
  checkOut: '2026-12-14',
  amount: 126000,
  channel: 'direct',
  status: 'confirmed',
  cleanerId: null,
  notes: '',
  source: 'manual',
  payments: [],
  ...o,
});
const withBookings = (bookings: Booking[]): Db => ({ ...emptyDb(), bookings });

describe('derived payment figures', () => {
  it('deposit then balance', () => {
    let b = bk({ payments: [pay('d', 'deposit', 25200)] });
    expect(paidSoFar(b, T)).toBe(25200);
    expect(balanceDue(b, T)).toBe(100800);
    expect(paymentStatus(b, T)).toBe('deposit');
    b = { ...b, payments: [...b.payments!, pay('x', 'balance', 100800)] };
    expect(balanceDue(b, T)).toBe(0);
    expect(paymentStatus(b, T)).toBe('paid');
  });
  it('paid in several parts stays "Deposit paid" until the last part', () => {
    const b = bk({ amount: 1000, payments: [pay('1', 'deposit', 300), pay('2', 'balance', 300), pay('3', 'balance', 399.99)] });
    expect(balanceDue(b, T)).toBe(0.01);
    expect(paymentStatus(b, T)).toBe('deposit');
    expect(paymentStatus({ ...b, payments: [...b.payments!, pay('4', 'balance', 0.01)] }, T)).toBe('paid');
  });
  it('unpaid, zero totals and missing payments', () => {
    expect(paymentStatus(bk({}), T)).toBe('unpaid');
    expect(paymentStatus(bk({ amount: 0 }), T)).toBe('paid');
    const legacy = bk({});
    delete legacy.payments;
    expect(paidSoFar(legacy, T)).toBe(0);
  });
  it('refunds are subtracted; cancelled bookings owe nothing', () => {
    const kept = bk({ status: 'cancelled', payments: [pay('d', 'deposit', 25200)] });
    expect(balanceDue(kept, T)).toBe(0);
    expect(paidSoFar(kept, T)).toBe(25200);
    const refunded = bk({ status: 'cancelled', payments: [pay('d', 'deposit', 25200), pay('r', 'refund', 25200)] });
    expect(paidSoFar(refunded, T)).toBe(0);
  });
  it('received by payment date, expected from confirmed balances', () => {
    const bs = [
      bk({ id: 'a', payments: [pay('1', 'deposit', 100, '2026-11-20'), pay('2', 'balance', 200, '2026-12-01')] }),
      bk({ id: 'b', amount: 500, payments: [pay('3', 'platform', 500, '2026-10-01')] }),
      bk({ id: 'c', status: 'cancelled', payments: [pay('4', 'deposit', 50, '2026-11-25'), pay('5', 'refund', 50, '2026-11-26')] }),
      bk({ id: 'd', propertyId: 'p2', amount: 80, payments: [pay('6', 'deposit', 30, '2026-11-02')] }),
    ];
    expect(receivedInRange(bs, { start: '2026-11-01', end: '2026-12-01' })).toBe(100 + 50 - 50 + 30);
    expect(receivedInRange(bs, { start: '2026-11-01', end: '2026-12-01' }, 'p2')).toBe(30);
    expect(expectedBalances(bs, T)).toBe(126000 - 300 + 0 + 50);
  });
});

describe('defaultDeposit', () => {
  it('pre-fills a % of the total only when a default is set', () => {
    expect(defaultDeposit(126000, 20)).toBe(25200);
    expect(defaultDeposit(126000, null)).toBeNull();
    expect(defaultDeposit(0, 20)).toBeNull();
    expect(defaultDeposit(1000, 150)).toBe(1000);
  });
});

describe('migratePayments', () => {
  it('gives old bookings one payment for the full total and keeps legacy fields', () => {
    const old = [
      { ...bk({ id: 'past', checkIn: '2026-11-01', checkOut: '2026-11-03', paymentMethod: 'mpesa', paymentRef: 'ABC' }), payoutReceived: false },
      { ...bk({ id: 'future', checkIn: '2027-01-05', checkOut: '2027-01-07' }), payoutReceived: false },
      { ...bk({ id: 'air', channel: 'airbnb', amount: 500 }), payoutReceived: true },
      { ...bk({ id: 'cxl', status: 'cancelled' }), payoutReceived: false },
    ].map((b) => {
      const x = { ...b } as Booking;
      delete x.payments;
      return x;
    });
    const { db, changed } = migratePayments(withBookings(old), T);
    expect(changed).toBe(4);
    const by = (id: string) => db.bookings.find((b) => b.id === id)!;
    expect(by('past').payments).toEqual([{ id: 'pay_mig_past', type: 'full', amount: 126000, date: '2026-11-01', method: 'mpesa', reference: 'ABC', migrated: true }]);
    expect(by('past').payoutReceived).toBe(false); // legacy field left in place
    expect(by('future').payments![0]).toMatchObject({ type: 'full', date: '2027-01-05' }); // dated at check-in, even when ahead
    expect(by('air').payments![0]).toMatchObject({ type: 'platform', method: 'platform', amount: 500, date: '2026-12-10', status: 'received' }); // old flag was set
    expect(by('future').payments![0].status).toBeUndefined();
    expect(by('cxl').payments).toEqual([]); // cancelled stays never counted as income
    expect(paymentStatus(by('past'), T)).toBe('paid');
    expect(migratePayments(db, T).changed).toBe(0); // runs once
  });
  it('old platform bookings: payout expected until the stay has started (unless already marked received)', () => {
    const x = { ...bk({ id: 'air2', channel: 'booking', checkIn: '2027-02-01', checkOut: '2027-02-03' }), payoutReceived: false } as Booking;
    delete x.payments;
    const m = migratePayments(withBookings([x]), T).db.bookings[0];
    expect(m.payments![0]).toMatchObject({ type: 'platform', status: 'expected', date: '2027-02-01' });
    expect(paymentStatus(m, T)).toBe('payout');
  });
  it('"Other" channel migrates like a direct booking', () => {
    const x = { ...bk({ id: 'o', channel: 'other', checkIn: '2026-11-01' }) } as Booking;
    delete x.payments;
    expect(migratePayments(withBookings([x]), T).db.bookings[0].payments![0].type).toBe('full');
  });
});

describe('expected platform payouts', () => {
  const air = bk({ channel: 'airbnb', amount: 24000, payments: [{ id: 'po', type: 'platform', amount: 24000, date: '2026-12-11', method: 'platform', reference: '', status: 'expected' }] });
  it('do not count as received and are not owed by the guest', () => {
    expect(payoutDateFor('2026-12-10')).toBe('2026-12-11');
    expect(paidSoFar(air, T)).toBe(0);
    expect(pendingAmount(air, T)).toBe(24000);
    expect(balanceDue(air, T)).toBe(0);
    expect(paymentStatus(air, T)).toBe('payout');
    expect(receivedInRange([air], { start: '2026-12-01', end: '2027-01-01' })).toBe(0);
    expect(expectedBalances([air], T)).toBe(24000);
  });
  it('count once marked received (dated the day it is marked)', () => {
    const r = markPayoutReceived(withBookings([air]), 'b1', 'po', T, T);
    expect(r.ok).toBe(true);
    const b = r.ok ? r.db.bookings[0] : air;
    expect(b.payments![0]).toMatchObject({ status: 'received', date: T });
    expect(paymentStatus(b, T)).toBe('paid');
    expect(receivedInRange([b], { start: '2026-12-01', end: '2027-01-01' })).toBe(24000);
    expect(r.ok && markPayoutReceived(r.db, 'b1', 'po', T, T).ok).toBe(false);
  });
});

describe('addBookingPayment / removeBookingPayment', () => {
  const db = withBookings([bk({ payments: [pay('d', 'deposit', 25200)] })]);
  it('records a balance payment up to what is owed', () => {
    const r = addBookingPayment(db, 'b1', { type: 'balance', amount: 100800, date: T, method: 'mpesa', reference: 'qwe 1' }, T, 'p2');
    expect(r.ok && paymentStatus(r.db.bookings[0], T)).toBe('paid');
    expect(r.ok && r.db.bookings[0].payments![1].reference).toBe('QWE 1');
    expect(addBookingPayment(db, 'b1', { type: 'balance', amount: 100801, date: T, method: null, reference: '' }, T, 'x').ok).toBe(false);
    expect(addBookingPayment(db, 'b1', { type: 'balance', amount: 0, date: T, method: null, reference: '' }, T, 'x').ok).toBe(false);
    expect(addBookingPayment(db, 'b1', { type: 'balance', amount: 5, date: '2026-12-31', method: null, reference: '' }, T, 'x').ok).toBe(false);
    expect(addBookingPayment(db, 'b1', { type: 'refund', amount: 30000, date: T, method: null, reference: '' }, T, 'x').ok).toBe(false);
    const cxl = withBookings([bk({ status: 'cancelled', payments: [pay('d', 'deposit', 100)] })]);
    expect(addBookingPayment(cxl, 'b1', { type: 'balance', amount: 5, date: T, method: null, reference: '' }, T, 'x').ok).toBe(false);
  });
  it('the whole total paid in one go is a Full payment', () => {
    const unpaid = withBookings([bk({ amount: 5000, payments: [] })]);
    const r = addBookingPayment(unpaid, 'b1', { type: 'balance', amount: 5000, date: T, method: 'mpesa', reference: '' }, T, 'f');
    expect(r.ok && r.db.bookings[0].payments![0].type).toBe('full');
    const part = addBookingPayment(unpaid, 'b1', { type: 'balance', amount: 4000, date: T, method: 'mpesa', reference: '' }, T, 'f');
    expect(part.ok && part.db.bookings[0].payments![0].type).toBe('balance');
  });
  it('removes a payment recorded by mistake', () => {
    const r = removeBookingPayment(db, 'b1', 'd');
    expect(r.ok && r.db.bookings[0].payments).toEqual([]);
    expect(removeBookingPayment(db, 'b1', 'nope').ok).toBe(false);
  });
  it('search finds bookings by any payment reference, including migrated ones', () => {
    expect(matchesBookingSearch(bk({ payments: [pay('d', 'deposit', 1, T, 'SJK48XY')] }), 'sjk 48')).toBe(true);
    const old = { ...bk({ paymentRef: 'QWE12RTY' }) } as Booking;
    delete old.payments;
    const migrated = migratePayments(withBookings([old]), T).db.bookings[0];
    expect(migrated.payments![0].reference).toBe('QWE12RTY');
    expect(matchesBookingSearch(migrated, 'qwe12')).toBe(true);
    expect(matchesBookingSearch(bk({ payments: [pay('b', 'balance', 1, T, 'SECOND9')] }), 'second9')).toBe(true);
  });
});

describe('receipts and invoice sync', () => {
  const base = (o: Partial<Invoice>, b: Booking): Db => {
    const d = withBookings([b]);
    const inv: Invoice = { ...newDraft(d, 'i1', T, 'now', 'l1'), bookingId: 'b1', fromBookingPayments: true, currency: 'KES', lines: [{ id: 'l1', description: 'Stay', quantity: 1, unitPrice: 12600000 }], ...o };
    return { ...d, invoices: [inv] };
  };
  const run = (d: Db, at = 'now') => syncBookingInvoices(assignReceiptNumbers(d, T), at, T);
  const deposit = bk({ payments: [pay('d', 'deposit', 25200, '2026-11-20', 'DEP1')] });

  it('gives each received payment one permanent receipt number, used by its invoice', () => {
    let d = run(base({}, deposit));
    expect(d.bookings[0].payments![0].receiptNumber).toBe('RCT-0001');
    expect(d.invoices[0].payments).toMatchObject([{ id: 'd', amount: 2520000, label: 'Deposit', reference: 'DEP1', receiptNumber: 'RCT-0001' }]);
    d = run({ ...d, invoices: [{ ...d.invoices[0], status: 'issued', number: 'INV-0001' }] });
    expect(d.invoices[0].payments[0].receiptNumber).toBe('RCT-0001');
    expect(d.settings.invoice.nextReceiptNumber).toBe(2);
    expect(assignReceiptNumbers(d, T)).toBe(d); // never renumbered
  });

  it('does not number or show expected or future-dated payments until their date', () => {
    const later = bk({ payments: [pay('f', 'full', 126000, '2026-12-20')] });
    const d = run(base({ status: 'issued', number: 'INV-0001' }, later));
    expect(d.bookings[0].payments![0].receiptNumber).toBeUndefined();
    expect(d.invoices[0].payments).toEqual([]);
    const after = syncBookingInvoices(assignReceiptNumbers(d, '2026-12-20'), 'later', '2026-12-20');
    expect(after.invoices[0].payments.map((p) => p.receiptNumber)).toEqual(['RCT-0001']);
  });

  it('adds the balance with its own number; removals follow the booking', () => {
    let d = run(base({ status: 'issued', number: 'INV-0001' }, deposit));
    d = { ...d, bookings: [{ ...d.bookings[0], payments: [...d.bookings[0].payments!, pay('bal', 'balance', 100800, T)] }] };
    d = run(d, 'later');
    expect(d.invoices[0].payments.map((p) => [p.label, p.receiptNumber])).toEqual([
      ['Deposit', 'RCT-0001'],
      ['Balance', 'RCT-0002'],
    ]);
    d = run({ ...d, bookings: [{ ...d.bookings[0], payments: [d.bookings[0].payments![0]] }] }, 'later');
    expect(d.invoices[0].payments.map((p) => p.receiptNumber)).toEqual(['RCT-0001']);
    expect(d.invoices[0].history.at(-1)!.type).toBe('payment_removed');
  });

  it('a reissued invoice shows the same receipt numbers', () => {
    let d = run(base({ status: 'issued', number: 'INV-0001' }, deposit));
    const r = voidForReissue({ ...d, bookings: [{ ...d.bookings[0], amount: 130000 }] }, 'i1', { amount: 130000 }, 'now');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const second: Invoice = { ...newDraft(r.db, 'i2', T, 'now', 'l2'), number: 'INV-0002', status: 'issued', bookingId: 'b1', fromBookingPayments: true, currency: 'KES' };
    d = run({ ...r.db, invoices: [...r.db.invoices, second] });
    expect(d.invoices.find((i) => i.id === 'i2')!.payments.map((p) => p.receiptNumber)).toEqual(['RCT-0001']);
    expect(d.invoices.find((i) => i.id === 'i1')!.payments.map((p) => p.receiptNumber)).toEqual(['RCT-0001']);
    expect(d.settings.invoice.nextReceiptNumber).toBe(2);
  });

  it('voids the invoice on refund, keeping it visible with the refund amount and date', () => {
    const d = run(base({ status: 'issued', number: 'INV-0001' }, bk({ status: 'cancelled', payments: [pay('d', 'deposit', 25200, '2026-11-20'), pay('r', 'refund', 25200, '2026-11-28')] })));
    expect(d.invoices[0]).toMatchObject({ status: 'void', voidReason: 'Booking cancelled. Refund of KES 25,200.00 on 28 Nov 2026.' });
    expect(d.invoices[0].payments.map((p) => p.label)).toEqual(['Deposit']);
    expect(syncBookingInvoices(d, 'later', T)).toBe(d);
  });

  it('voids the invoice when the booking is cancelled with nothing paid', () => {
    const d = run(base({ status: 'issued', number: 'INV-0001' }, bk({ status: 'cancelled', payments: [] })));
    expect(d.invoices[0]).toMatchObject({ status: 'void', voidReason: 'Booking cancelled. No payment was received.' });
  });

  it('deletes draft invoices when their booking is cancelled', () => {
    const d = run(base({}, bk({ status: 'cancelled', payments: [pay('d', 'deposit', 100)] })));
    expect(d.invoices).toEqual([]);
  });

  it('closes (not voids) the invoice when the deposit is kept; reopens if the booking is confirmed again', () => {
    let d = run(base({ status: 'issued', number: 'INV-0001' }, bk({ status: 'cancelled', payments: [pay('d', 'deposit', 25200)] })));
    expect(d.invoices[0].status).toBe('issued');
    expect(d.invoices[0].closed?.note).toBe('Cancelled, deposit retained (KES 25,200.00). Nothing more is due.');
    expect(displayStatus(d.invoices[0], T)).toBe('closed');
    expect(invBalance(d.invoices[0])).toBe(0);
    d = run({ ...d, bookings: [{ ...d.bookings[0], status: 'confirmed' }] }, 'later');
    expect(d.invoices[0].closed).toBeNull();
    expect(displayStatus(d.invoices[0], '2026-12-01')).toBe('partial');
  });

  it('does not copy expected payouts onto the invoice until received', () => {
    const air = bk({ channel: 'airbnb', payments: [{ id: 'po', type: 'platform', amount: 126000, date: '2026-12-11', method: 'platform', reference: '', status: 'expected' }] });
    let d = run(base({ status: 'issued', number: 'INV-0001' }, air));
    expect(d.invoices[0].payments).toEqual([]);
    const r = markPayoutReceived(d, 'b1', 'po', '2026-11-30', T);
    d = run(r.ok ? r.db : d, 'later');
    expect(d.invoices[0].payments.map((p) => [p.label, p.date, p.receiptNumber])).toEqual([['Platform payout', '2026-11-30', 'RCT-0001']]);
    expect(displayStatus(d.invoices[0], T)).toBe('paid');
    expect(markPayoutReceived(d, 'b1', 'po', T, T).ok).toBe(false);
  });

  it('flags a changed booking total and voids for reissue', () => {
    const d = base({ status: 'issued', number: 'INV-0001' }, bk({ amount: 130000 }));
    expect(invoiceTotalMismatch(d.invoices[0], d.bookings[0])).toBe(true);
    expect(mismatchedInvoices(d, { id: 'b1', amount: 126000 })).toEqual([]);
    const r = voidForReissue(d, 'i1', d.bookings[0], 'now');
    expect(r.ok && r.db.invoices[0]).toMatchObject({ status: 'void', voidReason: 'Reissued: booking total changed from KES 126,000.00 to KES 130,000.00.' });
  });

  it('never touches invoices not made from booking payments, or void ones', () => {
    const own = base({ fromBookingPayments: undefined, status: 'issued', number: 'INV-0001' }, deposit);
    expect(syncBookingInvoices(own, 'now', T)).toBe(own);
    const voided = base({ status: 'void', number: 'INV-0001' }, deposit);
    expect(syncBookingInvoices(voided, 'now', T)).toBe(voided);
  });
});

describe('future-dated payments and the migration review', () => {
  it('a payment dated in the future counts as expected until its date', () => {
    const b = bk({ amount: 1000, payments: [pay('f', 'full', 1000, '2026-12-20')] });
    expect(paidSoFar(b, T)).toBe(0);
    expect(pendingAmount(b, T)).toBe(1000);
    expect(balanceDue(b, T)).toBe(0);
    expect(paymentStatusLabel(b, T)).toBe('Payment expected');
    expect(paymentStatusLabel({ ...b, channel: 'airbnb' }, T)).toBe('Payout expected');
    expect(expectedBalances([b], T)).toBe(1000);
    expect(paymentStatus(b, '2026-12-20')).toBe('paid');
    expect(receivedInRange([b], { start: '2026-12-01', end: '2027-01-01' }, undefined, T)).toBe(0);
    expect(receivedInRange([b], { start: '2026-12-01', end: '2027-01-01' }, undefined, '2026-12-20')).toBe(1000);
  });

  it('flags migrated future direct stays for review; confirming records what was paid', () => {
    const fut = { ...bk({ id: 'f1', checkIn: '2027-01-05', checkOut: '2027-01-07', amount: 1000 }) } as Booking;
    const fut2 = { ...bk({ id: 'f2', checkIn: '2027-01-10', checkOut: '2027-01-12', amount: 500 }) } as Booking;
    const past = { ...bk({ id: 'p1', checkIn: '2026-11-01', checkOut: '2026-11-03' }) } as Booking;
    for (const x of [fut, fut2, past]) delete x.payments;
    let d = migratePayments(withBookings([fut, fut2, past]), T).db;
    expect(bookingsToReview(d).map((b) => b.id)).toEqual(['f1', 'f2']);
    const part = confirmMigratedPayment(d, 'f1', 300, '2026-11-25', T);
    expect(part.ok).toBe(true);
    if (!part.ok) return;
    d = part.db;
    const f1 = d.bookings.find((b) => b.id === 'f1')!;
    expect(f1.payments).toEqual([expect.objectContaining({ type: 'deposit', amount: 300, date: '2026-11-25' })]);
    expect(f1.payments![0].needsReview).toBeUndefined();
    expect(paymentStatus(f1, T)).toBe('deposit');
    expect(confirmMigratedPayment(d, 'f2', 600, T, T).ok).toBe(false); // more than the total
    const none = confirmMigratedPayment(d, 'f2', 0, '', T);
    expect(none.ok && none.db.bookings.find((b) => b.id === 'f2')!.payments).toEqual([]);
    expect(none.ok && bookingsToReview(none.db)).toEqual([]);
  });

  it('dismissing keeps remaining payments as recorded', () => {
    const fut = { ...bk({ id: 'f1', checkIn: '2027-01-05', checkOut: '2027-01-07' }) } as Booking;
    delete fut.payments;
    const d = dismissMigrationReview(migratePayments(withBookings([fut]), T).db);
    expect(bookingsToReview(d)).toEqual([]);
    expect(d.bookings[0].payments![0]).toMatchObject({ type: 'full', date: '2027-01-05' });
  });
});
