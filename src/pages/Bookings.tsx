import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Field, Modal } from '../components/Modal';
import { PageHeader } from '../components/Panels';
import { Badge, DemoBadge, EmptyState } from '../components/States';
import { useData, useReadyDb } from '../data/DataContext';
import { formatDate } from '../lib/dates';
import { newId } from '../lib/format';
import { allConflicts, findConflicts, matchesBookingSearch } from '../lib/bookings';
import { CHANNEL_LABEL, PAYMENT_METHOD_LABEL, SOURCE_LABEL } from '../lib/labels';
import { bookingNights, isReceived } from '../lib/metrics';
import type { Booking, Channel, Db, PaymentMethod } from '../lib/types';
import { useNewParam } from './Properties';
import { BookingCalendar } from '../components/BookingCalendar';
import { Segmented } from '../components/Segmented';
import { oneOf, useLocalState } from '../components/useLocalState';

export function Bookings() {
  const db = useReadyDb();
  const { update, today, money } = useData();
  const [isNew, clearNew] = useNewParam();
  const [adding, setAdding] = useState(isNew);
  const [editing, setEditing] = useState<Booking | null>(null);
  const [property, setProperty] = useState('all');
  const [when, setWhen] = useState<'all' | 'upcoming' | 'past'>('all');
  const [q, setQ] = useState('');
  const [view, setView] = useLocalState<'list' | 'calendar'>('bookings-view', 'list', oneOf(['list', 'calendar'] as const));
  const [calUnitPick, setCalUnit] = useState<string | null>(null);
  // Prefilled new booking from the calendar (same form and same records as "Add booking").
  const [prefill, setPrefill] = useState<Partial<Booking> | null>(null);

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
      <PageHeader title="Bookings" subtitle="Stays across all your properties. Amount is the booking income for the whole stay.">
        <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
          Add booking
        </button>
      </PageHeader>
      <div className="row-gap">
        <Segmented
          label="Bookings view"
          value={view}
          onChange={setView}
          options={[
            { value: 'list', label: 'List' },
            { value: 'calendar', label: 'Calendar' },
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
        <div className="banner banner-warn conflicts" role="status">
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
                <th scope="col" className="num">Amount</th>
                <th scope="col">Channel</th>
                <th scope="col">Status</th>
                <th scope="col">Payout</th>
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
                    {b.source === 'ical' && <Badge tone="info">iCal import</Badge>} {conflictIds.has(b.id) && <Badge tone="bad">Conflict</Badge>}
                  </th>
                  <td>{propName(b.propertyId)}</td>
                  <td><time dateTime={b.checkIn}>{formatDate(b.checkIn)}</time></td>
                  <td><time dateTime={b.checkOut}>{formatDate(b.checkOut)}</time></td>
                  <td className="num">{bookingNights(b)}</td>
                  <td className="num">{money(b.amount)}</td>
                  <td>{CHANNEL_LABEL[b.channel]}</td>
                  <td>{b.status === 'confirmed' ? <Badge tone="good">Confirmed</Badge> : <Badge>Cancelled</Badge>}</td>
                  <td>
                    {b.status === 'cancelled' ? (
                      '-'
                    ) : isReceived(b, today) ? (
                      <Badge tone="good">Received</Badge>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-xs"
                        onClick={() => update((d) => ({ ...d, bookings: d.bookings.map((x) => (x.id === b.id ? { ...x, payoutReceived: true } : x)) }))}
                      >
                        Mark received<span className="sr-only"> for {b.guestName || 'guest'}</span>
                      </button>
                    )}
                  </td>
                  <td>
                    {b.paymentMethod ? PAYMENT_METHOD_LABEL[b.paymentMethod] : '-'}
                    {b.paymentRef && <span className="muted small block mono">{b.paymentRef}</span>}
                  </td>
                  <td>{cleanerName(b.cleanerId)}</td>
                  <td className="actions">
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
          <p className="muted small table-note">A payout counts as received once checkout has passed, or earlier if you mark it received.</p>
        </div>
      )}
      <Modal title={editing ? 'Edit booking' : 'Add booking'} open={adding || !!editing || !!prefill} onClose={close}>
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
  const [f, setF] = useState({
    propertyId: initial?.propertyId ?? db.properties[0]?.id ?? '',
    guestName: initial?.guestName ?? '',
    checkIn: initial?.checkIn ?? '',
    checkOut: initial?.checkOut ?? '',
    amount: initial?.amount !== undefined ? String(initial.amount) : '',
    channel: (initial?.channel ?? 'airbnb') as Channel,
    status: initial?.status ?? 'confirmed',
    payoutReceived: initial?.payoutReceived ?? false,
    cleanerId: initial?.cleanerId ?? '',
    notes: initial?.notes ?? '',
    paymentMethod: (initial?.paymentMethod ?? '') as PaymentMethod | '',
    paymentRef: initial?.paymentRef ?? '',
  });
  const clashes = findConflicts(db.bookings, { id: initial?.id, propertyId: f.propertyId, checkIn: f.checkIn, checkOut: f.checkOut, status: f.status });
  const propName = (id: string) => db.properties.find((p) => p.id === id)?.name ?? 'this property';
  const [err, setErr] = useState<string | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }));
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
        onSave({
          id: initial?.id ?? newId('bk'),
          propertyId: f.propertyId,
          guestName: f.guestName.trim(),
          checkIn: f.checkIn,
          checkOut: f.checkOut,
          amount,
          channel: f.channel,
          status: f.status,
          payoutReceived: f.payoutReceived,
          cleanerId: f.cleanerId || null,
          notes: f.notes,
          paymentMethod: f.paymentMethod || null,
          paymentRef: f.paymentRef.trim().toUpperCase(),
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
        <Field label={`Amount (${db.settings.currency})`} htmlFor="b-amt" hint="Booking income for the whole stay.">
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
        <Field label="Payment method" htmlFor="b-pm">
          <select id="b-pm" className="select" value={f.paymentMethod} onChange={(e) => set('paymentMethod', e.target.value as PaymentMethod | '')}>
            <option value="">Not recorded</option>
            {Object.entries(PAYMENT_METHOD_LABEL).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Payment reference" htmlFor="b-ref" hint="e.g. an M-Pesa code. Searchable on the Bookings page.">
          <input id="b-ref" value={f.paymentRef} onChange={(e) => set('paymentRef', e.target.value)} autoComplete="off" spellCheck={false} />
        </Field>
      </div>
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
      <div className="checkbox">
        <input id="b-paid" type="checkbox" checked={f.payoutReceived} onChange={(e) => set('payoutReceived', e.target.checked)} />
        <label htmlFor="b-paid">Payout already received</label>
      </div>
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
