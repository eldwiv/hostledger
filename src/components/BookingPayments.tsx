import { useState } from 'react';
import { balanceDue, paidSoFar, paymentStatus, paymentStatusLabel, PAYMENT_TYPE_LABEL, paymentsOf, round2, type PaymentInput } from '../lib/bookingPayments';
import { formatDate } from '../lib/dates';
import { PAYMENT_METHOD_LABEL } from '../lib/labels';
import type { Booking, PaymentMethod } from '../lib/types';
import { Field } from './Modal';
import { Badge } from './States';

const TONE = { unpaid: 'warn', deposit: 'info', payout: 'neutral', paid: 'good' } as const;

/** Payment status for the bookings list: derived from the booking's payments, never stored. */
export function PaymentStatusCell({ b, money, today }: { b: Booking; money: (v: number) => string; today: string }) {
  const paid = paidSoFar(b, today);
  if (b.status === 'cancelled') {
    if (paid > 0) return <span className="small">Kept {money(paid)}</span>;
    if (paymentsOf(b).some((p) => p.type === 'refund')) return <span className="small muted">Refunded</span>;
    return <>-</>;
  }
  const s = paymentStatus(b, today);
  const bal = balanceDue(b, today);
  const next = paymentsOf(b).find((p) => p.type !== 'refund' && (p.status === 'expected' || p.date > today));
  return (
    <span className="pay-status">
      <Badge tone={TONE[s]}>{paymentStatusLabel(b, today)}</Badge>
      {bal > 0 && <span className="small block">Balance {money(bal)}</span>}
      {next && <span className="small block">Expected {formatDate(next.date)}</span>}
    </span>
  );
}

/** The booking's payments as a short list (type, date, amount, method, reference). */
export function PaymentList({ b, money, today, onRemove }: { b: Pick<Booking, 'payments'>; money: (v: number) => string; today: string; onRemove?: (id: string) => void }) {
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
              {p.receiptNumber ? ` · ${p.receiptNumber}` : ''}
              {p.status === 'expected' ? ' · expected, not yet received' : p.date > today ? ' · counts as received on this date' : ''}
              {p.needsReview ? ' · to review' : ''}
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
  const bal = balanceDue(b, today);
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
        {b.guestName || 'Guest'}: total {money(b.amount)} · paid so far {money(paidSoFar(b, today))} · balance due <strong>{money(bal)}</strong>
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

/** "Mark received" for an expected platform payout: date pre-filled with today, editable (not in the future). */
export function MarkReceivedForm({
  b,
  today,
  money,
  onSave,
  onCancel,
}: {
  b: Booking;
  today: string;
  money: (v: number) => string;
  onSave: (paymentId: string, date: string) => string | null;
  onCancel: () => void;
}) {
  const payout = paymentsOf(b).find((p) => p.status === 'expected');
  const [date, setDate] = useState(today);
  const [err, setErr] = useState<string | null>(null);
  if (!payout) return <p className="muted">No payout is waiting to be marked received.</p>;
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setErr(onSave(payout.id, date));
      }}
    >
      <p className="muted small">
        {b.guestName || 'Guest'}: Platform payout of {money(payout.amount)}, expected {formatDate(payout.date)}.
      </p>
      <Field label="Date received" htmlFor="mr-date" hint="Pre-filled with today; change it if the payout arrived earlier.">
        <input id="mr-date" type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} autoFocus />
      </Field>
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
          Mark received
        </button>
      </div>
    </form>
  );
}

/**
 * One-time list of direct bookings migrated with a future check-in: their migrated Full payment is dated at
 * check-in, so the owner confirms what each guest actually paid. Disappears when all are reviewed or dismissed.
 */
export function MigrationReview({
  bookings,
  today,
  currency,
  money,
  propName,
  onConfirm,
  onDismiss,
}: {
  bookings: Booking[];
  today: string;
  currency: string;
  money: (v: number) => string;
  propName: (id: string) => string;
  onConfirm: (bookingId: string, amount: number, date: string) => string | null;
  onDismiss: () => void;
}) {
  if (!bookings.length) return null;
  return (
    <section className="card panel review-panel" aria-labelledby="review-h">
      <div className="panel-head">
        <h2 id="review-h">Review migrated future bookings ({bookings.length})</h2>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            if (window.confirm('Keep the remaining bookings as recorded (paid in full, dated at check-in) and dismiss this list?')) onDismiss();
          }}
        >
          Dismiss list
        </button>
      </div>
      <p className="muted small">
        These stays were saved before payments were tracked, so each was recorded as a Full payment dated at check-in, which counts as Expected until
        then. Enter what each guest has actually paid so far.
      </p>
      <ul className="review-list">
        {bookings.map((b) => (
          <ReviewRow key={b.id} b={b} today={today} currency={currency} money={money} propName={propName} onConfirm={onConfirm} />
        ))}
      </ul>
    </section>
  );
}

function ReviewRow({
  b,
  today,
  currency,
  money,
  propName,
  onConfirm,
}: {
  b: Booking;
  today: string;
  currency: string;
  money: (v: number) => string;
  propName: (id: string) => string;
  onConfirm: (bookingId: string, amount: number, date: string) => string | null;
}) {
  const [amount, setAmount] = useState(String(round2(b.amount)));
  const [date, setDate] = useState(today);
  const [err, setErr] = useState<string | null>(null);
  const id = `rv-${b.id}`;
  return (
    <li>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const v = Number(amount);
          if (amount.trim() === '' || !Number.isFinite(v)) return setErr('Enter an amount (0 if nothing was paid).');
          setErr(onConfirm(b.id, v, date));
        }}
      >
        <p className="strong">
          {b.guestName || 'Guest'} <span className="muted small">· {propName(b.propertyId)} · check-in {formatDate(b.checkIn)} · total {money(b.amount)}</span>
        </p>
        <div className="review-fields">
          <div className="field">
            <label htmlFor={`${id}-amt`}>Paid so far ({currency})</label>
            <input id={`${id}-amt`} type="number" min="0" step="any" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor={`${id}-date`}>Date received</label>
            <input id={`${id}-date`} type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <button type="submit" className="btn btn-primary">
            Confirm<span className="sr-only"> payment for {b.guestName || 'guest'}</span>
          </button>
        </div>
        {err && (
          <p className="form-error" role="alert">
            {err}
          </p>
        )}
      </form>
    </li>
  );
}
