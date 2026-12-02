import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Field, Modal } from '../components/Modal';
import { PageHeader } from '../components/Panels';
import { Badge, DemoBadge, EmptyState } from '../components/States';
import { useData, useReadyDb } from '../data/DataContext';
import { formatDate } from '../lib/dates';
import { newId } from '../lib/format';
import { allConflicts, findConflicts, matchesBookingSearch } from '../lib/bookings';
import { CHANNEL_LABEL, PAYMENT_METHOD_LABEL, SOURCE_LABEL } from '../lib/labels';
import { bookingNights } from '../lib/metrics';
import {
  addBookingPayment,
  balanceDue,
  bookingsToReview,
  confirmMigratedPayment,
  dismissMigrationReview,
  defaultDeposit,
  isPlatformChannel,
  markPayoutReceived,
  mismatchedInvoices,
  paidSoFar,
  payoutDateFor,
  paymentsOf,
  paymentStatusLabel,
  round2,
  voidForReissue,
} from '../lib/bookingPayments';
import { formatMinor } from '../lib/money';
import { invoiceTotal } from '../lib/invoices';
import type { Booking, BookingPayment, Channel, Db, PaymentMethod } from '../lib/types';
import { MarkReceivedForm, MigrationReview, PaymentList, PaymentStatusCell, RecordBalanceForm } from '../components/BookingPayments';
import { useNewParam } from './Properties';
import { BookingCalendar } from '../components/BookingCalendar';
import { Segmented } from '../components/Segmented';
import { oneOf, useLocalState } from '../components/useLocalState';

export function Bookings() {
  const db = useReadyDb();
  const { update, today, money } = useData();
  const [isNew, clearNew] = useNewParam();
  // ?new=1 (e.g. the sidebar's Add booking) opens the form, also when this page is already showing.
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Booking | null>(null);
  const [property, setProperty] = useState('all');
  const [when, setWhen] = useState<'all' | 'upcoming' | 'past'>('all');
  const [q, setQ] = useState('');
  const [view, setView] = useLocalState<'list' | 'calendar'>('bookings-view', 'list', oneOf(['list', 'calendar'] as const));
  const [calUnitPick, setCalUnit] = useState<string | null>(null);
  // Prefilled new booking from the calendar (same form and same records as "Add booking").
  const [prefill, setPrefill] = useState<Partial<Booking> | null>(null);
  // Booking whose balance payment is being recorded.
  const [recording, setRecording] = useState<Booking | null>(null);
  const navigate = useNavigate();
  // Booking whose expected platform payout is being marked received (date pre-filled with today, editable).
  const [marking, setMarking] = useState<Booking | null>(null);
  const markReceived = (b: Booking) => setMarking(b);
  /** Issued totals stay fixed: void the old invoice and start a new one from the booking. */
  const reissue = (b: Booking) => {
    const inv = mismatchedInvoices(db, b)[0];
    if (!inv) return;
    if (!window.confirm(`Void ${inv.number} (issued for ${formatMinor(invoiceTotal(inv), inv.currency)}) and create a new invoice for the current total? Payments carry over to the new invoice.`)) return;
    const r = voidForReissue(db, inv.id, b, new Date().toISOString());
    if (!r.ok) return;
    update(() => r.db);
    navigate(`/app/invoices/new?booking=${b.id}`);
  };

  const list = useMemo(() => {
    return db.bookings
      .filter((b) => property === 'all' || b.propertyId === property)
      .filter((b) => (when === 'upcoming' ? b.checkOut > today : when === 'past' ? b.checkOut <= today : true))
      .filter((b) => matchesBookingSearch(b, q))
      .sort((a, b) => (a.checkIn < b.checkIn ? 1 : -1));
  }, [db.bookings, property, when, q, today]);

  const conflicts = useMemo(() => allConflicts(db.bookings), [db.bookings]);
  const conflictIds = useMemo(() => new Set(conflicts.flat().map((b) => b.id)), [conflicts]);
  const propName = (id: string) => db.properties.find((p) => p.id === id)?.name ?? 'Unknown';
  const cleanerName = (id: string | null) => (id ? (db.cleaners.find((c) => c.id === id)?.name ?? '-') : '-');
  const close = () => {
    setAdding(false);
    setEditing(null);
    setPrefill(null);
    clearNew();
  };
  const removeBooking = (b: Booking) => {
    if (window.confirm('Delete this booking?')) update((d) => ({ ...d, bookings: d.bookings.filter((x) => x.id !== b.id) }));
  };
  const calUnit =
    calUnitPick && db.properties.some((p) => p.id === calUnitPick)
      ? calUnitPick
      : property !== 'all' && db.properties.some((p) => p.id === property)
        ? property
        : (db.properties[0]?.id ?? '');

  if (db.properties.length === 0) {
    return (
      <div className="page">
        <PageHeader title="Bookings" subtitle="Stays across all your properties." />
        <div className="card">
          <EmptyState title="Add a property first" action={<Link className="btn btn-primary" to="/app/properties?new=1">Add a property</Link>}>
            Bookings belong to a property.
          </EmptyState>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <PageHeader title="Bookings" subtitle="Stays across all your properties. Payment status comes from the payments recorded on each booking.">
        <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
          Add booking
        </button>
      </PageHeader>
      <MigrationReview
        bookings={bookingsToReview(db)}
        today={today}
        currency={db.settings.currency}
        money={money}
        propName={propName}
        onConfirm={(id, amount, date) => {
          const r = confirmMigratedPayment(db, id, amount, date, today);
          if (!r.ok) return r.error;
          update(() => r.db);
          return null;
        }}
        onDismiss={() => update((d) => dismissMigrationReview(d))}
      />
      <div className="row-gap">
        <Segmented
          label="Bookings view"
          value={view}
          onChange={setView}
          options={[
            { value: 'calendar', label: 'Calendar' },
            { value: 'list', label: 'List' },
          ]}
        />
      </div>
      {view === 'list' && (
        <div className="filters" role="group" aria-label="Filter bookings">
          <div className="field-inline">
            <label htmlFor="bf-prop">Property</label>
            <select id="bf-prop" className="select" value={property} onChange={(e) => setProperty(e.target.value)}>
              <option value="all">All properties</option>
              {db.properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field-inline">
            <label htmlFor="bf-when">Show</label>
            <select id="bf-when" className="select" value={when} onChange={(e) => setWhen(e.target.value as typeof when)}>
              <option value="all">All stays</option>
              <option value="upcoming">Current & upcoming</option>
              <option value="past">Completed</option>
            </select>
          </div>
          <div className="field-inline">
            <label htmlFor="bf-q">Guest or payment reference</label>
            <input id="bf-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. name or M-Pesa code" />
          </div>
        </div>
      )}
      {conflicts.length > 0 && (
        <div className="banner banner-bad conflicts" role="status">
          <div>
            <strong>
              Conflicts: {conflicts.length} double booking{conflicts.length === 1 ? '' : 's'}
            </strong>
            <ul>
              {conflicts.map(([a, b]) => (
                <li key={`${a.id}-${b.id}`}>
                  {propName(a.propertyId)}: {a.guestName || 'Guest'} ({formatDate(a.checkIn, { year: false })} to {formatDate(a.checkOut, { year: false })}) overlaps{' '}
                  {b.guestName || 'Guest'} ({formatDate(b.checkIn, { year: false })} to {formatDate(b.checkOut, { year: false })})
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {view === 'calendar' ? (
        <BookingCalendar
          db={db}
          today={today}
          money={money}
          unitId={calUnit}
          onUnitChange={setCalUnit}
          onAdd={(b) => setPrefill(b)}
          onEdit={(b) => setEditing(b)}
          onDelete={removeBooking}
          onRecordBalance={(b) => setRecording(b)}
          onMarkReceived={markReceived}
        />
      ) : list.length === 0 ? (
        <div className="card">
          <EmptyState
            title={db.bookings.length ? 'No bookings match these filters' : 'No bookings yet'}
            action={
              <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
                Add a booking
              </button>
            }
          >
            {db.bookings.length ? 'Try a different filter.' : 'Record a stay, or import an iCal file from Synced bookings.'}
          </EmptyState>
        </div>
      ) : (
        <div className="card table-wrap">
          <table className="table">
            <caption className="sr-only">Bookings</caption>
            <thead>
              <tr>
                <th scope="col">Guest</th>
                <th scope="col">Property</th>
                <th scope="col">Check-in</th>
                <th scope="col">Check-out</th>
                <th scope="col" className="num">Nights</th>
                <th scope="col" className="num">Total</th>
                <th scope="col">Channel</th>
                <th scope="col">Status</th>
                <th scope="col">Payment status</th>
                <th scope="col">Payment</th>
                <th scope="col">Cleaner</th>
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {list.map((b) => (
                <tr key={b.id} className={b.status === 'cancelled' ? 'row-muted' : undefined}>
                  <th scope="row">
                    {b.guestName || 'Guest'} <DemoBadge show={b.source === 'demo'} />
                    {b.source === 'ical' && <Badge tone="info">iCal import</Badge>} {conflictIds.has(b.id) && <Badge tone="bad">Conflict</Badge>}{' '}
                    {mismatchedInvoices(db, b).length > 0 && <Badge tone="warn">Invoice total differs</Badge>}
                  </th>
                  <td>{propName(b.propertyId)}</td>
                  <td><time dateTime={b.checkIn}>{formatDate(b.checkIn)}</time></td>
                  <td><time dateTime={b.checkOut}>{formatDate(b.checkOut)}</time></td>
                  <td className="num">{bookingNights(b)}</td>
                  <td className="num">{money(b.amount)}</td>
                  <td>{CHANNEL_LABEL[b.channel]}</td>
                  <td>{b.status === 'confirmed' ? <Badge tone="good">Confirmed</Badge> : <Badge>Cancelled</Badge>}</td>
                  <td>
                    <PaymentStatusCell b={b} money={money} today={today} />
                  </td>
                  <td>
                    <LastPayment b={b} />
                  </td>
                  <td>{cleanerName(b.cleanerId)}</td>
                  <td className="actions">
                    {b.status === 'confirmed' && paymentsOf(b).some((x) => x.status === 'expected') && (
                      <button type="button" className="btn btn-sm btn-primary" onClick={() => markReceived(b)}>
                        Mark received<span className="sr-only"> payout for {b.guestName || 'guest'}</span>
                      </button>
                    )}
                    {mismatchedInvoices(db, b).length > 0 && (
                      <button type="button" className="btn btn-sm" onClick={() => reissue(b)}>
                        Reissue invoice<span className="sr-only"> for {b.guestName || 'guest'}</span>
                      </button>
                    )}
                    {b.status === 'confirmed' && balanceDue(b, today) > 0 && (
                      <button type="button" className="btn btn-sm btn-primary" onClick={() => setRecording(b)}>
                        Record balance<span className="sr-only"> payment for {b.guestName || 'guest'}</span>
                      </button>
                    )}
                    <Link className="btn btn-sm" to={`/app/invoices/new?booking=${b.id}`}>
                      Invoice<span className="sr-only"> booking for {b.guestName || 'guest'}</span>
                    </Link>
                    <button type="button" className="btn btn-sm" onClick={() => setEditing(b)}>
                      Edit<span className="sr-only"> booking for {b.guestName || 'guest'}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => removeBooking(b)}
                    >
                      Delete<span className="sr-only"> booking for {b.guestName || 'guest'}</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small table-note">Total is what the guest pays for the stay. Payment status and balance come from the payments recorded on each booking.</p>
        </div>
      )}
      <Modal title="Mark payout received" open={!!marking} onClose={() => setMarking(null)}>
        {marking && (
          <MarkReceivedForm
            b={db.bookings.find((x) => x.id === marking.id) ?? marking}
            today={today}
            money={money}
            onCancel={() => setMarking(null)}
            onSave={(pid, date) => {
              const r = markPayoutReceived(db, marking.id, pid, date, today);
              if (!r.ok) return r.error;
              update(() => r.db);
              setMarking(null);
              return null;
            }}
          />
        )}
      </Modal>
      <Modal title="Record balance payment" open={!!recording} onClose={() => setRecording(null)}>
        {recording && (
          <RecordBalanceForm
            b={db.bookings.find((x) => x.id === recording.id) ?? recording}
            today={today}
            currency={db.settings.currency}
            money={money}
            onCancel={() => setRecording(null)}
            onSave={(p) => {
              const r = addBookingPayment(db, recording.id, p, today, newId('pay'));
              if (!r.ok) return r.error;
              update(() => r.db);
              setRecording(null);
              return null;
            }}
          />
        )}
      </Modal>
      <Modal title={editing ? 'Edit booking' : 'Add booking'} open={adding || isNew || !!editing || !!prefill} onClose={close}>
        <BookingForm
          db={db}
          initial={editing ?? prefill}
          onCancel={close}
          onSave={(b) => {
            update((d) => ({ ...d, bookings: editing ? d.bookings.map((x) => (x.id === b.id ? b : x)) : [...d.bookings, b] }));
            close();
          }}
        />
      </Modal>
    </div>
  );
}

/** Most recent payment's method and the references of all payments (searchable). */
function LastPayment({ b }: { b: Booking }) {
  const list = paymentsOf(b);
  if (!list.length) return <>-</>;
  const last = list[list.length - 1];
  const refs = list.map((p) => p.reference).filter(Boolean);
  return (
    <>
      {last.method ? PAYMENT_METHOD_LABEL[last.method] : '-'}
      {refs.length > 0 && <span className="muted small block mono">{refs.join(', ')}</span>}
    </>
  );
}

export function BookingForm({
  db,
  initial,
  onSave,
  onCancel,
  submitLabel = 'Save booking',
}: {
  db: Db;
  initial: Partial<Booking> | null;
  onSave: (b: Booking) => void;
  onCancel: () => void;
  submitLabel?: string;
}) {
  const { today, money } = useData();
  const currency = db.settings.currency;
  const initialPayments = initial?.payments ?? [];
  const onlyPayout = initialPayments.length === 1 && initialPayments[0].type === 'platform' ? initialPayments[0] : null;
  const [f, setF] = useState({
    propertyId: initial?.propertyId ?? db.properties[0]?.id ?? '',
    guestName: initial?.guestName ?? '',
    checkIn: initial?.checkIn ?? '',
    checkOut: initial?.checkOut ?? '',
    amount: initial?.amount !== undefined ? String(initial.amount) : '',
    channel: (initial?.channel ?? 'airbnb') as Channel,
    status: initial?.status ?? 'confirmed',
    cleanerId: initial?.cleanerId ?? '',
    notes: initial?.notes ?? '',
    // Deposit received (direct bookings with no payments yet)
    depositAmount: '',
    depositTouched: false,
    depositDate: today,
    depositMethod: '' as PaymentMethod | '',
    depositRef: '',
    // Platform payout (Airbnb, Booking.com)
    payoutDate: onlyPayout?.date ?? '',
    payoutDateTouched: !!onlyPayout,
    payoutRef: onlyPayout?.reference ?? '',
    // Cancelling a booking that has payments
    cancelChoice: '' as '' | 'keep' | 'refund',
    refundDate: today,
    // Cancelling a platform booking whose payout is still expected
    cancelPayoutAmount: '0',
    cancelPayoutDate: today,
  });
  const [payments, setPayments] = useState<BookingPayment[]>(initialPayments);
  const clashes = findConflicts(db.bookings, { id: initial?.id, propertyId: f.propertyId, checkIn: f.checkIn, checkOut: f.checkOut, status: f.status });
  const propName = (id: string) => db.properties.find((p) => p.id === id)?.name ?? 'this property';
  const [err, setErr] = useState<string | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }));

  const total = f.amount.trim() !== '' && Number.isFinite(Number(f.amount)) ? Number(f.amount) : 0;
  const platform = isPlatformChannel(f.channel);
  // Which payment section applies: platform payout (none yet, or just the one payout), a deposit (no payments yet), or the existing list.
  const mode: 'payout' | 'deposit' | 'list' =
    platform && (payments.length === 0 || (payments.length === 1 && payments[0].type === 'platform')) ? 'payout' : !platform && payments.length === 0 ? 'deposit' : 'list';
  // The default deposit % pre-fills new bookings only: an existing booking with no payments really has none.
  const prefill = initial ? null : defaultDeposit(total, db.settings.depositPercent);
  const depositText = f.depositTouched ? f.depositAmount : prefill !== null ? String(prefill) : '';
  const depositValue = depositText.trim() === '' ? 0 : Number(depositText);
  // Platform payouts are expected the day after check-in (until you change the date) and count once marked received.
  const payoutDate = f.payoutDateTouched ? f.payoutDate : f.checkIn ? payoutDateFor(f.checkIn) : '';
  const pending: BookingPayment[] =
    mode === 'payout' && total > 0
      ? [
          {
            id: payments[0]?.id ?? 'new-payout',
            type: 'platform',
            amount: total,
            date: payoutDate,
            method: 'platform',
            reference: f.payoutRef.trim().toUpperCase(),
            status: payments[0]?.status ?? 'expected',
          },
        ]
      : mode === 'deposit' && depositValue > 0 && Number.isFinite(depositValue)
        ? [
            {
              id: 'new-deposit',
              // The whole total paid in one go is a Full payment.
              type: round2(depositValue) === round2(total) ? 'full' : 'deposit',
              amount: depositValue,
              date: f.depositDate,
              method: f.depositMethod || null,
              reference: f.depositRef.trim().toUpperCase(),
            },
          ]
        : mode === 'list'
          ? payments
          : [];
  const preview = { amount: total, status: f.status as Booking['status'], payments: pending };
  const paid = paidSoFar(preview, today);
  const showCancelChoice = f.status === 'cancelled' && paid > 0 && initial?.status !== 'cancelled';
  // Cancelling a platform booking with its payout still expected: ask what (if anything) the platform paid.
  const showPayoutCancel = f.status === 'cancelled' && initial?.status !== 'cancelled' && pending.some((p) => p.status === 'expected');
  const cancelPayout = f.cancelPayoutAmount.trim() === '' ? NaN : Number(f.cancelPayoutAmount);
  const overpaid = round2(paid - total);

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const amount = Number(f.amount);
        if (!f.propertyId) return setErr('Choose a property.');
        if (!f.checkIn || !f.checkOut) return setErr('Enter check-in and check-out dates.');
        if (f.checkOut <= f.checkIn) return setErr('Check-out must be after check-in.');
        if (f.amount === '' || !Number.isFinite(amount) || amount < 0) return setErr('Enter an amount of 0 or more.');
        if (mode === 'deposit' && depositText.trim() !== '') {
          if (!Number.isFinite(depositValue) || depositValue < 0) return setErr('Enter a deposit of 0 or more.');
          if (depositValue > amount) return setErr('The deposit cannot be more than the total for the stay.');
          if (depositValue > 0 && (!f.depositDate || f.depositDate > today)) return setErr('Enter the date the deposit was received (not in the future).');
        }
        if (mode === 'payout' && amount > 0 && !payoutDate) return setErr('Enter the payout date.');
        if (showCancelChoice && !f.cancelChoice) return setErr('Choose whether to keep or refund what was paid.');
        if (f.cancelChoice === 'refund' && showCancelChoice && (!f.refundDate || f.refundDate > today)) return setErr('Enter the refund date (not in the future).');
        if (showPayoutCancel) {
          if (!Number.isFinite(cancelPayout) || cancelPayout < 0) return setErr('Enter how much the platform paid out (0 if nothing).');
          if (cancelPayout > amount) return setErr('The payout cannot be more than the total for the stay.');
          if (cancelPayout > 0 && (!f.cancelPayoutDate || f.cancelPayoutDate > today)) return setErr('Enter the date the payout arrived (not in the future).');
        }
        let saved: BookingPayment[] = pending.map((p) => (p.id.startsWith('new-') ? { ...p, id: newId('pay') } : p));
        if (showCancelChoice && f.cancelChoice === 'refund')
          saved = [...saved, { id: newId('pay'), type: 'refund', amount: paid, date: f.refundDate, method: null, reference: '' }];
        // Cancelled: an expected platform payout is replaced by what actually arrived (nothing if 0).
        if (f.status === 'cancelled') {
          saved = saved.filter((p) => p.status !== 'expected');
          if (showPayoutCancel && cancelPayout > 0)
            saved = [
              ...saved,
              { id: newId('pay'), type: 'platform', amount: round2(cancelPayout), date: f.cancelPayoutDate, method: 'platform', reference: f.payoutRef.trim().toUpperCase(), status: 'received' },
            ];
        }
        onSave({
          // Keep fields this form doesn't edit (legacy payoutReceived, paymentMethod, paymentRef) exactly as stored.
          ...(initial?.id ? (initial as Booking) : {}),
          id: initial?.id ?? newId('bk'),
          propertyId: f.propertyId,
          guestName: f.guestName.trim(),
          checkIn: f.checkIn,
          checkOut: f.checkOut,
          amount,
          channel: f.channel,
          status: f.status,
          cleanerId: f.cleanerId || null,
          notes: f.notes,
          payments: saved,
          source: initial?.source ?? 'manual',
        });
      }}
    >
      {initial?.source && <p className="muted small">Source: {SOURCE_LABEL[initial.source]}</p>}
      <div className="form-grid">
        <Field label="Property" htmlFor="b-prop">
          <select id="b-prop" className="select" value={f.propertyId} onChange={(e) => set('propertyId', e.target.value)}>
            {db.properties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Guest name" htmlFor="b-guest">
          <input id="b-guest" value={f.guestName} onChange={(e) => set('guestName', e.target.value)} />
        </Field>
        <Field label="Check-in" htmlFor="b-in">
          <input id="b-in" type="date" value={f.checkIn} onChange={(e) => set('checkIn', e.target.value)} required />
        </Field>
        <Field label="Check-out" htmlFor="b-out">
          <input id="b-out" type="date" value={f.checkOut} onChange={(e) => set('checkOut', e.target.value)} required />
        </Field>
        <Field label={`Total for the stay (${currency})`} htmlFor="b-amt" hint="What the guest pays in all for this stay.">
          <input id="b-amt" type="number" min="0" step="any" inputMode="decimal" value={f.amount} onChange={(e) => set('amount', e.target.value)} required />
        </Field>
        <Field label="Channel" htmlFor="b-ch">
          <select id="b-ch" className="select" value={f.channel} onChange={(e) => set('channel', e.target.value as Channel)}>
            {Object.entries(CHANNEL_LABEL).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Status" htmlFor="b-st">
          <select id="b-st" className="select" value={f.status} onChange={(e) => set('status', e.target.value as Booking['status'])}>
            <option value="confirmed">Confirmed</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </Field>
        <Field label="Cleaner" htmlFor="b-cl">
          <select id="b-cl" className="select" value={f.cleanerId} onChange={(e) => set('cleanerId', e.target.value)}>
            <option value="">None assigned</option>
            {db.cleaners.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
      </div>

      {mode === 'deposit' && (
        <fieldset className="pay-section">
          <legend>Deposit received</legend>
          <div className="form-grid">
            <Field
              label={`Deposit amount (${currency})`}
              htmlFor="b-dep-amt"
              hint={
                db.settings.depositPercent
                  ? `Pre-filled with your default ${db.settings.depositPercent}% of the total. Leave empty if nothing was paid yet.`
                  : 'Leave empty if nothing was paid yet. You can set a default % in Settings.'
              }
            >
              <input
                id="b-dep-amt"
                type="number"
                min="0"
                step="any"
                inputMode="decimal"
                value={depositText}
                onChange={(e) => setF((s) => ({ ...s, depositAmount: e.target.value, depositTouched: true }))}
              />
            </Field>
            <Field label="Date received" htmlFor="b-dep-date">
              <input id="b-dep-date" type="date" max={today} value={f.depositDate} onChange={(e) => set('depositDate', e.target.value)} />
            </Field>
            <Field label="Method" htmlFor="b-dep-method">
              <select id="b-dep-method" className="select" value={f.depositMethod} onChange={(e) => set('depositMethod', e.target.value as PaymentMethod | '')}>
                <option value="">Not recorded</option>
                {Object.entries(PAYMENT_METHOD_LABEL).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Reference" htmlFor="b-dep-ref" hint="e.g. an M-Pesa code. Searchable on the Bookings page.">
              <input id="b-dep-ref" value={f.depositRef} onChange={(e) => set('depositRef', e.target.value)} autoComplete="off" spellCheck={false} />
            </Field>
          </div>
        </fieldset>
      )}
      {mode === 'payout' && (
        <fieldset className="pay-section">
          <legend>Platform payout</legend>
          <p className="muted small">
            {CHANNEL_LABEL[f.channel]} bookings are recorded as one Platform payout for the full total; no deposit is taken.{' '}
            {payments[0] && payments[0].status !== 'expected'
              ? 'This payout has been received.'
              : 'It stays “expected” and doesn’t count as received until you mark it received.'}
          </p>
          <div className="form-grid">
            <Field label={payments[0] && payments[0].status !== 'expected' ? 'Payout received on' : 'Payout expected on'} htmlFor="b-pay-date" hint="Defaults to the day after check-in.">
              <input id="b-pay-date" type="date" value={payoutDate} onChange={(e) => setF((s) => ({ ...s, payoutDate: e.target.value, payoutDateTouched: true }))} />
            </Field>
            <Field label="Reference (optional)" htmlFor="b-pay-ref">
              <input id="b-pay-ref" value={f.payoutRef} onChange={(e) => set('payoutRef', e.target.value)} autoComplete="off" spellCheck={false} />
            </Field>
          </div>
        </fieldset>
      )}
      {mode === 'list' && (
        <fieldset className="pay-section">
          <legend>Payments</legend>
          <PaymentList b={{ payments }} money={money} today={today} onRemove={(id) => setPayments((ps) => ps.filter((p) => p.id !== id))} />
          <p className="muted small">Record further payments with “Record balance payment” on the booking. Removing a payment here takes effect when you save.</p>
        </fieldset>
      )}

      <dl className="pay-summary" aria-live="polite">
        <div>
          <dt>Paid so far</dt>
          <dd>{money(paid)}</dd>
        </div>
        <div>
          <dt>Balance due</dt>
          <dd className={balanceDue(preview, today) > 0 ? 'strong' : undefined}>{money(balanceDue(preview, today))}</dd>
        </div>
        <div>
          <dt>Payment status</dt>
          <dd>{f.status === 'cancelled' ? 'Cancelled' : paymentStatusLabel({ ...preview, channel: f.channel }, today)}</dd>
        </div>
      </dl>
      {initial?.id &&
        mismatchedInvoices(db, { id: initial.id, amount: total }).map((inv) => (
          <p key={inv.id} className="form-warning" role="status">
            Invoice {inv.number} was issued for {formatMinor(invoiceTotal(inv), inv.currency)}. Issued invoices keep their total; after saving you can reissue it from the bookings list.
          </p>
        ))}
      {overpaid > 0 && f.status === 'confirmed' && (
        <p className="form-warning" role="status">
          Payments are {money(overpaid)} more than the total for the stay.
        </p>
      )}

      {showPayoutCancel && (
        <fieldset className="pay-section">
          <legend>Was any payout received from {CHANNEL_LABEL[f.channel]}?</legend>
          <div className="form-grid">
            <Field label={`Payout received (${currency})`} htmlFor="b-cxl-payout" hint="0 clears the expected payout. Any other amount is recorded as a Platform payout.">
              <input
                id="b-cxl-payout"
                type="number"
                min="0"
                step="any"
                inputMode="decimal"
                value={f.cancelPayoutAmount}
                onChange={(e) => set('cancelPayoutAmount', e.target.value)}
              />
            </Field>
            {cancelPayout > 0 && (
              <Field label="Date received" htmlFor="b-cxl-payout-date">
                <input id="b-cxl-payout-date" type="date" max={today} value={f.cancelPayoutDate} onChange={(e) => set('cancelPayoutDate', e.target.value)} />
              </Field>
            )}
          </div>
        </fieldset>
      )}
      {showCancelChoice && (
        <fieldset className="pay-section">
          <legend>{money(paid)} was already paid. What happens to it?</legend>
          <div className="checkbox">
            <input type="radio" id="b-cxl-keep" name="b-cxl" checked={f.cancelChoice === 'keep'} onChange={() => set('cancelChoice', 'keep')} />
            <label htmlFor="b-cxl-keep">Keep it as income</label>
          </div>
          <div className="checkbox">
            <input type="radio" id="b-cxl-refund" name="b-cxl" checked={f.cancelChoice === 'refund'} onChange={() => set('cancelChoice', 'refund')} />
            <label htmlFor="b-cxl-refund">Refund it (records a Refund payment of {money(paid)})</label>
          </div>
          {f.cancelChoice === 'refund' && (
            <Field label="Refund date" htmlFor="b-refund-date">
              <input id="b-refund-date" type="date" max={today} value={f.refundDate} onChange={(e) => set('refundDate', e.target.value)} />
            </Field>
          )}
        </fieldset>
      )}

      {clashes.length > 0 && (
        <div className="form-warning" role="status">
          <strong>Double booking:</strong> {propName(f.propertyId)} already has {clashes.length === 1 ? 'a confirmed booking' : `${clashes.length} confirmed bookings`} on these
          nights:
          <ul>
            {clashes.map((c) => (
              <li key={c.id}>
                {c.guestName || 'Guest'}, {formatDate(c.checkIn)} to {formatDate(c.checkOut)}
              </li>
            ))}
          </ul>
          You can still save; check the dates first.
        </div>
      )}
      <Field label="Notes" htmlFor="b-notes">
        <textarea id="b-notes" rows={2} value={f.notes} onChange={(e) => set('notes', e.target.value)} />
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
          {submitLabel}
        </button>
      </div>
    </form>
  );
}
