import { formatDate } from './dates';
import { amountPaid, balanceDue, daysOverdue, displayStatus, invoiceTotal, type DisplayStatus } from './invoices';
import type { Booking, Invoice } from './types';

/** True when an invoice made from a booking's payments has its balance due on the check-in date. */
export function dueAtCheckIn(inv: Invoice, booking?: Booking | null): boolean {
  return !!inv.fromBookingPayments && !!booking && inv.dueDate === booking.checkIn;
}

/** "Due 7 Mar 2027" or, for booking invoices due on arrival, "Due at check-in, 7 Mar 2027". */
export function dueText(inv: Invoice, booking?: Booking | null, prefix = 'Due'): string {
  return `${prefix}${dueAtCheckIn(inv, booking) ? ' at check-in,' : ''} ${formatDate(inv.dueDate)}`;
}

/** Status pill tone per display status, shared by the on-screen invoice and the PDF. */
export const PILL_TONE: Record<DisplayStatus, 'muted' | 'gold' | 'rust' | 'good'> = {
  draft: 'muted',
  unpaid: 'gold',
  partial: 'gold',
  overdue: 'rust',
  paid: 'good',
  void: 'muted',
  closed: 'muted',
};

export interface BannerContent {
  title: string;
  sub: string;
  amount: number;
  amountLabel: string;
}

/**
 * Status banner wording for an invoice. Comes only from its real status, payments and dates;
 * nothing about deposits is implied. Shared so the screen and the PDF always say the same thing.
 */
export function bannerContent(inv: Invoice, today: string, money: (m: number) => string, booking?: Booking | null): BannerContent {
  const status = displayStatus(inv, today);
  const total = invoiceTotal(inv);
  const paid = amountPaid(inv);
  const balance = balanceDue(inv);
  const lastPayment = inv.payments.length ? inv.payments[inv.payments.length - 1] : null;
  const days = daysOverdue(inv, today);
  switch (status) {
    case 'draft':
      return { title: 'Draft, not yet issued', sub: 'Issue it to assign a number and lock the content.', amount: total, amountLabel: 'Total' };
    case 'unpaid':
      return { title: 'Payment due, not yet received', sub: `${dueText(inv, booking)}.`, amount: balance, amountLabel: 'Balance due' };
    case 'partial':
      return {
        title: 'Partly paid, balance outstanding',
        sub: `${money(paid)} received so far. ${dueText(inv, booking, 'Balance due')}.`,
        amount: balance,
        amountLabel: 'Balance due',
      };
    case 'overdue':
      return {
        title: `Overdue by ${days} day${days === 1 ? '' : 's'}`,
        sub: `Payment was due ${formatDate(inv.dueDate)}.`,
        amount: balance,
        amountLabel: 'Balance due',
      };
    case 'paid':
      return { title: 'Paid in full', sub: lastPayment ? `Last payment received ${formatDate(lastPayment.date)}.` : '', amount: total, amountLabel: 'Total paid' };
    case 'void':
      return { title: 'Void', sub: inv.voidReason ? `Reason: ${inv.voidReason}` : '', amount: total, amountLabel: 'Total' };
    case 'closed':
      return { title: 'Cancelled, deposit retained', sub: `The booking was cancelled. ${money(paid)} was kept; nothing more is due.`, amount: paid, amountLabel: 'Kept' };
  }
}
