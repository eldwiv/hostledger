import { describe, expect, it } from 'vitest';
import {
  addBookingPayment,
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
import { newDraft } from './invoices';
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
    expect(by('past').payments).toEqual([{ id: 'pay_mig_past', type: 'balance', amount: 126000, date: '2026-11-01', method: 'mpesa', reference: 'ABC', migrated: true }]);
    expect(by('past').payoutReceived).toBe(false); // legacy field left in place
    expect(by('future').payments![0].date).toBe(T); // check-in still ahead: dated today
    expect(by('air').payments![0]).toMatchObject({ type: 'platform', method: 'platform', amount: 500 });
    expect(by('cxl').payments).toEqual([]); // cancelled stays never counted as income
    expect(paymentStatus(by('past'))).toBe('paid');
    expect(migratePayments(db, T).changed).toBe(0); // runs once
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
  it('removes a payment recorded by mistake', () => {
    const r = removeBookingPayment(db, 'b1', 'd');
    expect(r.ok && r.db.bookings[0].payments).toEqual([]);
    expect(removeBookingPayment(db, 'b1', 'nope').ok).toBe(false);
  });
  it('search finds bookings by any payment reference', () => {
    expect(matchesBookingSearch(bk({ payments: [pay('d', 'deposit', 1, T, 'SJK48XY')] }), 'sjk 48')).toBe(true);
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

  it('never touches invoices not made from booking payments, or void ones, and skips refunds', () => {
    const own = base({ fromBookingPayments: undefined, status: 'issued', number: 'INV-0001' }, deposit);
    expect(syncBookingInvoices(own, 'now')).toBe(own);
    const voided = base({ status: 'void', number: 'INV-0001' }, deposit);
    expect(syncBookingInvoices(voided, 'now')).toBe(voided);
    const refunded = base({ status: 'issued', number: 'INV-0001' }, bk({ status: 'cancelled', payments: [pay('d', 'deposit', 100), pay('r', 'refund', 100)] }));
    expect(syncBookingInvoices(refunded, 'now').invoices[0].payments.map((p) => p.label)).toEqual(['Deposit']);
  });
});
