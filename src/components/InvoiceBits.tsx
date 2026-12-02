import { formatDate } from '../lib/dates';
import { daysOverdue, displayStatus, STATUS_LABEL, type DisplayStatus } from '../lib/invoices';
import type { Invoice } from '../lib/types';
import { Badge } from './States';

const TONE: Record<DisplayStatus, 'neutral' | 'good' | 'warn' | 'bad' | 'info'> = {
  draft: 'neutral',
  void: 'neutral',
  closed: 'neutral',
  paid: 'good',
  overdue: 'bad',
  partial: 'warn',
  unpaid: 'info',
};

export function InvoiceStatusBadge({ inv, today }: { inv: Invoice; today: string }) {
  const s = displayStatus(inv, today);
  const days = daysOverdue(inv, today);
  return (
    <Badge tone={TONE[s]}>
      {STATUS_LABEL[s]}
      {s === 'overdue' && ` · ${days} day${days === 1 ? '' : 's'}`}
    </Badge>
  );
}

export function DeliveryBadge({ inv }: { inv: Invoice }) {
  if (inv.status === 'draft') return null;
  if (inv.delivery === 'failed') return <Badge tone="bad">Delivery failed</Badge>;
  if (inv.delivery === 'sent') return <Badge>Sent</Badge>;
  return <Badge>Not sent</Badge>;
}

export function invoiceLabel(inv: Invoice) {
  return inv.number ?? `Draft (${formatDate(inv.createdAt.slice(0, 10))})`;
}
