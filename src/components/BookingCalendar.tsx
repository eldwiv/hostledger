import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { addDays, formatDate, startOfMonth } from '../lib/dates';
import { isSpanStart, monthTitle, sameMonth, shiftMonth, summarise, unitMonth, type CalendarDay } from '../lib/calendar';
import { CHANNEL_LABEL } from '../lib/labels';
import { balanceDue, paidSoFar, paymentsOf, paymentStatus, paymentStatusLabel } from '../lib/bookingPayments';
import { bookingNights } from '../lib/metrics';
import type { Booking, Db, RecordSource } from '../lib/types';
import { Badge, DemoBadge } from './States';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const SOURCE_SHORT: Record<RecordSource, string> = { manual: 'Manual', ical: 'iCal import', demo: 'Demo' };

const longDate = (d: string) => `${WEEKDAY_NAMES[(new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7]}, ${formatDate(d)}`;

/**
 * Month calendar for one unit. Reads the same db.bookings (and pending imports in db.synced) as
 * the bookings list; adding, editing and deleting go through the page's existing handlers.
 */
export function BookingCalendar({
  db,
  today,
  money,
  unitId,
  onUnitChange,
  onAdd,
  onEdit,
  onDelete,
  onRecordBalance,
  onMarkReceived,
}: {
  db: Db;
  today: string;
  money: (v: number) => string;
  unitId: string;
  onUnitChange: (id: string) => void;
  onAdd: (prefill: Partial<Booking>) => void;
  onEdit: (b: Booking) => void;
  onDelete: (b: Booking) => void;
  onRecordBalance: (b: Booking) => void;
  onMarkReceived: (b: Booking) => void;
}) {
  const [month, setMonth] = useState(() => startOfMonth(today));
  const [selected, setSelected] = useState(today);
  const wantFocus = useRef(false);
  const gridRef = useRef<HTMLTableElement>(null);

  const weeks = useMemo(() => unitMonth(db.bookings, db.synced, unitId, month), [db.bookings, db.synced, unitId, month]);
  const summary = useMemo(() => summarise(weeks), [weeks]);
  const unit = db.properties.find((p) => p.id === unitId);
  const days = weeks.flat();
  const selectedDay: CalendarDay | undefined = days.find((d) => d.date === selected);
  const focusable = days.some((d) => d.date === selected) ? selected : days.find((d) => d.inMonth)!.date;

  useEffect(() => {
    if (!wantFocus.current) return;
    wantFocus.current = false;
    gridRef.current?.querySelector<HTMLButtonElement>(`button[data-date="${selected}"]`)?.focus();
  }, [selected, month]);

  const goMonth = (n: number) => {
    const m = shiftMonth(month, n);
    setMonth(m);
    if (!sameMonth(selected, m)) setSelected(m);
  };
  const moveTo = (date: string) => {
    wantFocus.current = true;
    if (!sameMonth(date, month)) setMonth(startOfMonth(date));
    setSelected(date);
  };
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, date: string) => {
    const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
    const map: Record<string, number | undefined> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
      Home: -weekday,
      End: 6 - weekday,
    };
    if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault();
      const m = shiftMonth(month, e.key === 'PageUp' ? -1 : 1);
      wantFocus.current = true;
      setMonth(m);
      setSelected(m);
      return;
    }
    const by = map[e.key];
    if (by === undefined) return;
    e.preventDefault();
    moveTo(addDays(date, by));
  };

  const describe = (d: CalendarDay) => {
    const parts = [longDate(d.date)];
    if (d.date === today) parts.push('today');
    if (d.conflict) parts.push('conflict: overlapping stays');
    if (d.bookings.length) {
      for (const b of d.bookings) {
        const bal = balanceDue(b, today);
        parts.push(`booked, ${b.guestName || 'guest'}, ${money(b.amount)} total, ${bal > 0 ? `balance due ${money(bal)}` : 'paid in full'}, ${CHANNEL_LABEL[b.channel]}`);
      }
    } else if (d.pending.length) parts.push('imported stay awaiting review');
    else parts.push('available');
    for (const b of d.checkOuts) parts.push(`${b.guestName || 'guest'} checks out`);
    return parts.join('; ');
  };

  return (
    <section className="card cal-panel" aria-labelledby="cal-h">
      <div className="cal-toolbar">
        <div className="field-inline">
          <label htmlFor="cal-unit">Unit</label>
          <select id="cal-unit" className="select" value={unitId} onChange={(e) => onUnitChange(e.target.value)}>
            {db.properties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="cal-nav">
          <button type="button" className="icon-btn" onClick={() => goMonth(-1)} aria-label="Previous month">
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
              <path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <h2 id="cal-h" className="cal-title" aria-live="polite">
            {monthTitle(month)}
          </h2>
          <button type="button" className="icon-btn" onClick={() => goMonth(1)} aria-label="Next month">
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
              <path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setMonth(startOfMonth(today));
              setSelected(today);
            }}
          >
            Today
          </button>
        </div>
      </div>

      <p className="cal-summary muted small">
        {unit?.name}: {summary.bookedNights} booked night{summary.bookedNights === 1 ? '' : 's'} · {summary.availableNights} available
        {summary.pendingNights > 0 && ` · ${summary.pendingNights} imported, awaiting review`}
        {summary.bookingsInMonth.length === 0 && summary.pendingNights === 0 && ' · No bookings this month.'}
      </p>
      {summary.conflictNights > 0 && (
        <p className="banner banner-bad" role="status">
          {summary.conflictNights} night{summary.conflictNights === 1 ? ' has' : 's have'} overlapping stays on {unit?.name}. They're marked in red with “!” below; nothing
          is hidden.
        </p>
      )}

      <ul className="cal-legend" aria-label="What the colours mean">
        <li>
          <span className="cal-key free" aria-hidden="true">8</span> Available
        </li>
        <li>
          <span className="cal-key booked" aria-hidden="true">
            <s>8</s>
          </span>{' '}
          Booked
        </li>
        <li>
          <span className="cal-key booked" aria-hidden="true">
            <span className="key-dot" />
            <s>8</s>
          </span>{' '}
          Balance still due (“Due …”, or a dot on phones)
        </li>
        <li>
          <span className="cal-key pending" aria-hidden="true">8</span> Imported, awaiting review
        </li>
        <li>
          <span className="cal-key conflict" aria-hidden="true">
            8<b>!</b>
          </span>{' '}
          Overlapping stays
        </li>
        <li>
          <span className="cal-key today" aria-hidden="true">
            <span>8</span>
          </span>{' '}
          Today
        </li>
        <li>
          <span className="cal-key selected" aria-hidden="true">8</span> Selected day
        </li>
        <li>
          <span className="cal-key out" aria-hidden="true">8</span> Other month
        </li>
      </ul>

      <table ref={gridRef} className="cal" aria-labelledby="cal-h" aria-describedby="cal-help">
        <thead>
          <tr>
            {WEEKDAYS.map((w, i) => (
              <th key={w} scope="col" abbr={WEEKDAY_NAMES[i]}>
                {w}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week[0].date}>
              {week.map((d) => {
                const booked = d.bookings.length > 0;
                const cls = [
                  'cal-day',
                  d.inMonth ? '' : 'out',
                  booked ? 'booked' : d.pending.length ? 'pending' : 'free',
                  d.conflict ? 'conflict' : '',
                  d.date === today ? 'today' : '',
                  d.date === selected ? 'selected' : '',
                ]
                  .filter(Boolean)
                  .join(' ');
                const label = d.bookings.find((b) => isSpanStart(b, d.date, month));
                return (
                  <td key={d.date}>
                    <button
                      type="button"
                      className={cls}
                      data-date={d.date}
                      tabIndex={d.date === focusable ? 0 : -1}
                      aria-pressed={d.date === selected}
                      aria-current={d.date === today ? 'date' : undefined}
                      aria-label={describe(d)}
                      onClick={() => setSelected(d.date)}
                      onKeyDown={(e) => onKey(e, d.date)}
                    >
                      <span className="cal-num">{Number(d.date.slice(8))}</span>
                      {d.conflict && <span className="cal-flag">!</span>}
                      {label && (
                        <span className="cal-label">
                          <span className="cal-guest">{label.guestName || 'Guest'}</span>
                          <span className="cal-amount">{money(label.amount)}</span>
                          {balanceDue(label, today) > 0 && <span className="cal-due">Due {money(balanceDue(label, today))}</span>}
                        </span>
                      )}
                      {d.bookings.some((b) => balanceDue(b, today) > 0) && <span className="cal-due-dot" aria-hidden="true" />}
                      {!booked && d.pending.length > 0 && d.pending[0].checkIn === d.date && <span className="cal-label cal-guest">Imported</span>}
                      {(booked || d.pending.length > 0) && <span className="cal-bar" aria-hidden="true" />}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p id="cal-help" className="muted small">
        Each day is a night. Check-out days are free unless another stay starts. Use arrow keys to move between days, Page Up and Page Down to change month.
      </p>

      {selectedDay && (
        <div className="cal-detail" aria-live="polite">
          <h3>{longDate(selectedDay.date)}</h3>
          {selectedDay.conflict && (
            <p className="form-error">
              Overlap: {selectedDay.bookings.length + selectedDay.pending.length} stays cover this night on {unit?.name}.
            </p>
          )}
          {selectedDay.bookings.length === 0 && selectedDay.pending.length === 0 && (
            <div className="row-gap">
              <span className="muted">Available on {unit?.name}.</span>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => onAdd({ propertyId: unitId, checkIn: selectedDay.date, checkOut: addDays(selectedDay.date, 1) })}
              >
                Add booking from this date
              </button>
            </div>
          )}
          <ul className="cal-stays">
            {selectedDay.bookings.map((b) => (
              <li key={b.id}>
                <div className="row-between">
                  <span className="strong">
                    {b.guestName || 'Guest'} <DemoBadge show={b.source === 'demo'} />
                  </span>
                  <span className="strong num">{money(b.amount)}</span>
                </div>
                <p className="small muted">
                  {formatDate(b.checkIn)} to {formatDate(b.checkOut)} · {bookingNights(b)} night{bookingNights(b) === 1 ? '' : 's'} · total for the stay
                </p>
                <p className="small">
                  Paid so far {money(paidSoFar(b, today))} · Balance due <strong>{money(balanceDue(b, today))}</strong> ·{' '}
                  <Badge tone={paymentStatus(b, today) === 'paid' ? 'good' : paymentStatus(b, today) === 'deposit' ? 'info' : paymentStatus(b, today) === 'payout' ? 'neutral' : 'warn'}>{paymentStatusLabel(b, today)}</Badge>
                </p>
                <p className="small">
                  <Badge>{CHANNEL_LABEL[b.channel]}</Badge> <Badge tone={b.source === 'ical' ? 'info' : 'neutral'}>{SOURCE_SHORT[b.source]}</Badge>
                </p>
                <div className="row-gap">
                  {paymentsOf(b).some((x) => x.status === 'expected') && (
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => onMarkReceived(b)}>
                      Mark payout received<span className="sr-only"> for {b.guestName || 'guest'}</span>
                    </button>
                  )}
                  {balanceDue(b, today) > 0 && (
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => onRecordBalance(b)}>
                      Record balance payment<span className="sr-only"> for {b.guestName || 'guest'}</span>
                    </button>
                  )}
                  <button type="button" className="btn btn-sm" onClick={() => onEdit(b)}>
                    Edit<span className="sr-only"> booking for {b.guestName || 'guest'}</span>
                  </button>
                  <button type="button" className="btn btn-sm btn-danger" onClick={() => onDelete(b)}>
                    Delete<span className="sr-only"> booking for {b.guestName || 'guest'}</span>
                  </button>
                </div>
              </li>
            ))}
            {selectedDay.pending.map((s) => (
              <li key={s.id}>
                <p className="strong">
                  {s.summary || 'Imported event'} <Badge tone="warn">Awaiting review</Badge>
                </p>
                <p className="small muted">
                  {formatDate(s.checkIn)} to {formatDate(s.checkOut)} · from an iCal calendar, which carries no amount
                </p>
                <Link className="btn btn-sm" to="/app/synced">
                  Review in Synced bookings
                </Link>
              </li>
            ))}
            {selectedDay.checkOuts
              .filter((b) => !selectedDay.bookings.includes(b))
              .map((b) => (
                <li key={`out-${b.id}`} className="muted small">
                  {b.guestName || 'Guest'} checks out this morning.
                </li>
              ))}
          </ul>
        </div>
      )}
    </section>
  );
}
