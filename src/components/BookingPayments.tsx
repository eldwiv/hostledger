import { useState } from 'react';
import { balanceDue, paidSoFar, paymentStatus, PAYMENT_STATUS_LABEL, PAYMENT_TYPE_LABEL, paymentsOf, type PaymentInput } from '../lib/bookingPayments';
import { formatDate } from '../lib/dates';
import { PAYMENT_METHOD_LABEL } from '../lib/labels';
import type { Booking, PaymentMethod } from '../lib/types';
import { Field } from './Modal';
import { Badge } from './States';

const TONE = { unpaid: 'warn', deposit: 'info', payout: 'neutral', paid: 'good' } as const;

/** Payment status for the bookings list: derived from the booking's payments, never stored. */
export function PaymentStatusCell({ b, money }: { b: Booking; money: (v: number) => string }) {
  const paid = paidSoFar(b);
  if (b.status === 'cancelled') {
    if (paid > 0) return <span className="small">Kept {money(paid)}</span>;
    if (paymentsOf(b).some((p) => p.type === 'refund')) return <span className="small muted">Refunded</span>;
    return <>-</>;
  }
  const s = paymentStatus(b);
  const bal = balanceDue(b);
  return (
    <span className="pay-status">
      <Badge tone={TONE[s]}>{PAYMENT_STATUS_LABEL[s]}</Badge>
      {bal > 0 && <span className="small block">Balance {money(bal)}</span>}
      {s === 'payout' && <span className="small block">Expected {formatDate(paymentsOf(b).find((p) => p.status === 'expected')?.date ?? '')}</span>}
    </span>
  );
}

/** The booking's payments as a short list (type, date, amount, method, reference). */
export function PaymentList({ b, money, onRemove }: { b: Pick<Booking, 'payments'>; money: (v: number) => string; onRemove?: (id: string) => void }) {
  const list = paymentsOf(b);
  if (!list.length) return <p className="muted small">No payments recorded.</p>;
  return (
    <ul className="pay-list">
      {list.map((p) => (
        <li key={p.id}>
          <span>
            <span className="strong">{PAYMENT_TYPE_LABEL[p.type]}</span> {p.type === 'refund' ? '−' : ''}
            {money(p.amount)}
            <span className="muted small block">
              {formatDate(p.date)}
              {p.method ? ` · ${PAYMENT_METHOD_LABEL[p.method]}` : ''}
              {p.reference ? ` · ${p.reference}` : ''}
              {p.status === 'expected' ? ' · expected, not yet received' : ''}
              {p.migrated ? ' · recorded automatically when payments were introduced' : ''}
            </span>
          </span>
          {onRemove && (
            <button type="button" className="btn btn-xs btn-danger" onClick={() => onRemove(p.id)}>
              Remove<span className="sr-only"> {PAYMENT_TYPE_LABEL[p.type]} payment</span>
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** "Record balance payment": amount pre-filled with what's still owed. */
export function RecordBalanceForm({
  b,
  today,
  currency,
  money,
  onSave,
  onCancel,
}: {
  b: Booking;
  today: string;
  currency: string;
  money: (v: number) => string;
  onSave: (p: PaymentInput) => string | null;
  onCancel: () => void;
}) {
  const bal = balanceDue(b);
  const [f, setF] = useState({ amount: String(bal), date: today, method: '' as PaymentMethod | '', reference: '' });
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const amount = Number(f.amount);
        if (f.amount.trim() === '' || !Number.isFinite(amount)) return setErr('Enter the amount received.');
        setErr(onSave({ type: 'balance', amount, date: f.date, method: f.method || null, reference: f.reference }));
      }}
    >
      <p className="muted small">
        {b.guestName || 'Guest'}: total {money(b.amount)} · paid so far {money(paidSoFar(b))} · balance due <strong>{money(bal)}</strong>
      </p>
      <div className="form-grid">
        <Field label={`Amount received (${currency})`} htmlFor="bal-amt" hint="Pre-filled with the balance due. Enter less for a part payment.">
          <input id="bal-amt" type="number" min="0" step="any" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} autoFocus />
        </Field>
        <Field label="Date received" htmlFor="bal-date">
          <input id="bal-date" type="date" max={today} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        </Field>
        <Field label="Method" htmlFor="bal-method">
          <select id="bal-method" className="select" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value as PaymentMethod | '' })}>
            <option value="">Not recorded</option>
            {Object.entries(PAYMENT_METHOD_LABEL).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Reference" htmlFor="bal-ref" hint="e.g. an M-Pesa code.">
          <input id="bal-ref" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} autoComplete="off" spellCheck={false} />
        </Field>
      </div>
      {err && (
        <p className="form-error" role="alert">
          {err}
        </p>
      )}
      <div className="form-actions">
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary">
          Record payment
        </button>
      </div>
    </form>
  );
}
