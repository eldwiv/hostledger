import { formatDate } from './dates';
import { amountPaid, balanceDue, daysOverdue, displayStatus, invoiceTotal, type DisplayStatus } from './invoices';
import type { Invoice } from './types';

/** Status pill tone per display status, shared by the on-screen invoice and the PDF. */
export const PILL_TONE: Record<DisplayStatus, 'muted' | 'gold' | 'rust' | 'good'> = {
  draft: 'muted',
  unpaid: 'gold',
  partial: 'gold',
  overdue: 'rust',
  paid: 'good',
  void: 'muted',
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
export function bannerContent(inv: Invoice, today: string, money: (m: number) => string): BannerContent {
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
      return { title: 'Payment due, not yet received', sub: `Due ${formatDate(inv.dueDate)}.`, amount: balance, amountLabel: 'Balance due' };
    case 'partial':
      return {
        title: 'Partly paid, balance outstanding',
        sub: `${money(paid)} received so far. Balance due ${formatDate(inv.dueDate)}.`,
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
  }
}
