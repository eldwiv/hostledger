import { describe, expect, it } from 'vitest';
import {
  addBookingPayment,
  expectedPayout,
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
    expect(paidSoFar(b)).toBe(25200);
    expect(balanceDue(b)).toBe(100800);
    expect(paymentStatus(b)).toBe('deposit');
    b = { ...b, payments: [...b.payments!, pay('x', 'balance', 100800)] };
    expect(balanceDue(b)).toBe(0);
    expect(paymentStatus(b)).toBe('paid');
  });
  it('paid in several parts stays "Deposit paid" until the last part', () => {
    const b = bk({ amount: 1000, payments: [pay('1', 'deposit', 300), pay('2', 'balance', 300), pay('3', 'balance', 399.99)] });
    expect(balanceDue(b)).toBe(0.01);
    expect(paymentStatus(b)).toBe('deposit');
    expect(paymentStatus({ ...b, payments: [...b.payments!, pay('4', 'balance', 0.01)] })).toBe('paid');
  });
  it('unpaid, zero totals and missing payments', () => {
    expect(paymentStatus(bk({}))).toBe('unpaid');
    expect(paymentStatus(bk({ amount: 0 }))).toBe('paid');
    const legacy = bk({});
    delete legacy.payments;
    expect(paidSoFar(legacy)).toBe(0);
  });
  it('refunds are subtracted; cancelled bookings owe nothing', () => {
    const kept = bk({ status: 'cancelled', payments: [pay('d', 'deposit', 25200)] });
    expect(balanceDue(kept)).toBe(0);
    expect(paidSoFar(kept)).toBe(25200);
    const refunded = bk({ status: 'cancelled', payments: [pay('d', 'deposit', 25200), pay('r', 'refund', 25200)] });
    expect(paidSoFar(refunded)).toBe(0);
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
    expect(expectedBalances(bs)).toBe(126000 - 300 + 0 + 50);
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
    expect(paymentStatus(by('past'))).toBe('paid');
    expect(migratePayments(db, T).changed).toBe(0); // runs once
  });
  it('old platform bookings: payout expected until the stay has started (unless already marked received)', () => {
    const x = { ...bk({ id: 'air2', channel: 'booking', checkIn: '2027-02-01', checkOut: '2027-02-03' }), payoutReceived: false } as Booking;
    delete x.payments;
    const m = migratePayments(withBookings([x]), T).db.bookings[0];
    expect(m.payments![0]).toMatchObject({ type: 'platform', status: 'expected', date: '2027-02-01' });
    expect(paymentStatus(m)).toBe('payout');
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
    expect(paidSoFar(air)).toBe(0);
    expect(expectedPayout(air)).toBe(24000);
    expect(balanceDue(air)).toBe(0);
    expect(paymentStatus(air)).toBe('payout');
    expect(receivedInRange([air], { start: '2026-12-01', end: '2027-01-01' })).toBe(0);
    expect(expectedBalances([air])).toBe(24000);
  });
  it('count once marked received (dated the day it is marked)', () => {
    const r = markPayoutReceived(withBookings([air]), 'b1', 'po', T);
    expect(r.ok).toBe(true);
    const b = r.ok ? r.db.bookings[0] : air;
    expect(b.payments![0]).toMatchObject({ status: 'received', date: T });
    expect(paymentStatus(b)).toBe('paid');
    expect(receivedInRange([b], { start: '2026-12-01', end: '2027-01-01' })).toBe(24000);
    expect(r.ok && markPayoutReceived(r.db, 'b1', 'po', T).ok).toBe(false);
  });
});

describe('addBookingPayment / removeBookingPayment', () => {
  const db = withBookings([bk({ payments: [pay('d', 'deposit', 25200)] })]);
  it('records a balance payment up to what is owed', () => {
    const r = addBookingPayment(db, 'b1', { type: 'balance', amount: 100800, date: T, method: 'mpesa', reference: 'qwe 1' }, T, 'p2');
    expect(r.ok && paymentStatus(r.db.bookings[0])).toBe('paid');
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

describe('syncBookingInvoices', () => {
  const base = (o: Partial<Invoice>, b: Booking): Db => {
    const d = withBookings([b]);
    const inv: Invoice = { ...newDraft(d, 'i1', T, 'now', 'l1'), bookingId: 'b1', fromBookingPayments: true, currency: 'KES', lines: [{ id: 'l1', description: 'Stay', quantity: 1, unitPrice: 12600000 }], ...o };
    return { ...d, invoices: [inv] };
  };
  const deposit = bk({ payments: [pay('d', 'deposit', 25200, '2026-11-20', 'DEP1')] });

  it('mirrors deposits into a draft without receipt numbers, then numbers them on issue', () => {
    let d = syncBookingInvoices(base({}, deposit), 'now');
    expect(d.invoices[0].payments).toMatchObject([{ id: 'd', amount: 2520000, label: 'Deposit', reference: 'DEP1', receiptNumber: '' }]);
    expect(d.settings.invoice.nextReceiptNumber).toBe(1);
    d = syncBookingInvoices({ ...d, invoices: [{ ...d.invoices[0], status: 'issued', number: 'INV-0001' }] }, 'now');
    expect(d.invoices[0].payments[0].receiptNumber).toBe('RCT-0001');
    expect(d.settings.invoice.nextReceiptNumber).toBe(2);
    expect(d.invoices[0].history.at(-1)!.detail).toContain('Deposit KES 25,200.00 received (RCT-0001)');
  });

  it('adds the balance and keeps earlier receipt numbers; removals follow the booking', () => {
    let d = syncBookingInvoices(base({ status: 'issued', number: 'INV-0001' }, deposit), 'now');
    d = { ...d, bookings: [{ ...d.bookings[0], payments: [...d.bookings[0].payments!, pay('bal', 'balance', 100800, T)] }] };
    d = syncBookingInvoices(d, 'later');
    expect(d.invoices[0].payments.map((p) => [p.label, p.receiptNumber])).toEqual([
      ['Deposit', 'RCT-0001'],
      ['Balance', 'RCT-0002'],
    ]);
    d = { ...d, bookings: [{ ...d.bookings[0], payments: [d.bookings[0].payments![0]] }] };
    d = syncBookingInvoices(d, 'later');
    expect(d.invoices[0].payments.map((p) => p.receiptNumber)).toEqual(['RCT-0001']);
    expect(d.invoices[0].history.at(-1)!.type).toBe('payment_removed');
  });

  it('voids the invoice on refund, keeping it visible with the refund amount and date', () => {
    const d = syncBookingInvoices(
      base({ status: 'issued', number: 'INV-0001' }, bk({ status: 'cancelled', payments: [pay('d', 'deposit', 25200, '2026-11-20'), pay('r', 'refund', 25200, '2026-11-28')] })),
      'now',
    );
    const inv = d.invoices[0];
    expect(inv.status).toBe('void');
    expect(inv.voidReason).toBe('Booking cancelled. Refund of KES 25,200.00 on 28 Nov 2026.');
    expect(inv.payments.map((p) => p.label)).toEqual(['Deposit']);
    expect(syncBookingInvoices(d, 'later')).toBe(d); // stays void, unchanged
  });

  it('closes (not voids) the invoice when the deposit is kept; reopens if the booking is confirmed again', () => {
    let d = syncBookingInvoices(base({ status: 'issued', number: 'INV-0001' }, bk({ status: 'cancelled', payments: [pay('d', 'deposit', 25200)] })), 'now');
    expect(d.invoices[0].status).toBe('issued');
    expect(d.invoices[0].closed?.note).toBe('Cancelled, deposit retained (KES 25,200.00). Nothing more is due.');
    expect(displayStatus(d.invoices[0], T)).toBe('closed');
    expect(invBalance(d.invoices[0])).toBe(0);
    d = syncBookingInvoices({ ...d, bookings: [{ ...d.bookings[0], status: 'confirmed' }] }, 'later');
    expect(d.invoices[0].closed).toBeNull();
    expect(displayStatus(d.invoices[0], '2026-12-01')).toBe('partial');
  });

  it('does not copy expected payouts onto the invoice until received', () => {
    const air = bk({ channel: 'airbnb', payments: [{ id: 'po', type: 'platform', amount: 126000, date: '2026-12-11', method: 'platform', reference: '', status: 'expected' }] });
    let d = syncBookingInvoices(base({ status: 'issued', number: 'INV-0001' }, air), 'now');
    expect(d.invoices[0].payments).toEqual([]);
    const r = markPayoutReceived(d, 'b1', 'po', T);
    d = syncBookingInvoices(r.ok ? r.db : d, 'later');
    expect(d.invoices[0].payments.map((p) => [p.label, p.receiptNumber])).toEqual([['Platform payout', 'RCT-0001']]);
    expect(displayStatus(d.invoices[0], T)).toBe('paid');
  });

  it('flags a changed booking total and voids for reissue', () => {
    const d = base({ status: 'issued', number: 'INV-0001' }, bk({ amount: 130000 }));
    expect(invoiceTotalMismatch(d.invoices[0], d.bookings[0])).toBe(true);
    expect(mismatchedInvoices(d, { id: 'b1', amount: 126000 })).toEqual([]);
    const r = voidForReissue(d, 'i1', d.bookings[0], 'now');
    expect(r.ok && r.db.invoices[0]).toMatchObject({ status: 'void', voidReason: 'Reissued: booking total changed from KES 126,000.00 to KES 130,000.00.' });
    expect(r.ok && mismatchedInvoices(r.db, d.bookings[0])).toEqual([]);
  });

  it('never touches invoices not made from booking payments, or void ones, and skips refunds', () => {
    const own = base({ fromBookingPayments: undefined, status: 'issued', number: 'INV-0001' }, deposit);
    expect(syncBookingInvoices(own, 'now')).toBe(own);
    const voided = base({ status: 'void', number: 'INV-0001' }, deposit);
    expect(syncBookingInvoices(voided, 'now')).toBe(voided);
    const draftRefunded = base({}, bk({ status: 'cancelled', payments: [pay('d', 'deposit', 100), pay('r', 'refund', 100)] }));
    const out = syncBookingInvoices(draftRefunded, 'now').invoices[0];
    expect(out.payments.map((p) => p.label)).toEqual(['Deposit']); // refunds aren't invoice payments
    expect(out.status).toBe('draft'); // only issued invoices are voided automatically
  });
});
