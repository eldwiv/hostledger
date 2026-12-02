import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Field, Modal } from '../components/Modal';
import { PageHeader, Panel } from '../components/Panels';
import { Badge, EmptyState } from '../components/States';
import { useData, useReadyDb } from '../data/DataContext';
import { formatDate } from '../lib/dates';
import { findConflicts } from '../lib/bookings';
import { parseIcal } from '../lib/ical';
import { bookingNights } from '../lib/metrics';
import type { SyncedEvent } from '../lib/types';
import { BookingForm } from './Bookings';
import { CHANNEL_LABEL } from '../lib/labels';
import { TableWrap } from '../components/TableWrap';

const CHANNELS = [
  { name: 'Airbnb API', note: 'No direct Airbnb connection. Use its calendar export (iCal) with nightly sync.' },
  { name: 'Booking.com API', note: 'No direct Booking.com connection. Use its calendar export (iCal) with nightly sync.' },
];

function NightlySyncCard() {
  const db = useReadyDb();
  const { syncNow, syncing } = useData();
  const last = db.settings.lastSync;
  const configured = !!db.settings.syncPassphrase;
  const fmt = (iso: string) => new Date(iso).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' });
  let badge = <Badge>Not set up</Badge>;
  if (configured && last?.generatedAt) badge = last.ok ? <Badge tone="good">Connected</Badge> : <Badge tone="warn">Partly failing</Badge>;
  else if (configured && last) badge = <Badge tone="bad">Error</Badge>;
  return (
    <div className="card channel">
      <div className="row-between">
        <h2 className="h3">Nightly iCal sync</h2>
        {badge}
      </div>
      {!configured ? (
        <p className="muted small">
          Fetches your channel calendars every night. Set it up in <Link to="/app/settings">Settings → Calendar sync</Link>.
        </p>
      ) : (
        <>
          {last?.generatedAt && <p className="small">Calendars fetched {fmt(last.generatedAt)}</p>}
          {last && (
            <p className="muted small" role="status">
              {last.message} <span className="block">Checked {fmt(last.checkedAt)}</span>
            </p>
          )}
          {last && last.feeds.length > 0 && (
            <ul className="feed-list small">
              {last.feeds.map((f, i) => (
                <li key={i}>
                  {f.key} · {CHANNEL_LABEL[f.channel] ?? f.channel}: {f.ok ? `${f.eventCount} event(s)` : <span className="neg">failed ({f.error})</span>}
                </li>
              ))}
            </ul>
          )}
          <div>
            <button type="button" className="btn btn-sm" onClick={() => void syncNow()} disabled={syncing}>
              {syncing ? 'Checking…' : 'Check for new stays'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export function SyncedBookings() {
  const db = useReadyDb();
  const { update } = useData();
  const [propertyId, setPropertyId] = useState(db.properties[0]?.id ?? '');
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  const [accepting, setAccepting] = useState<SyncedEvent | null>(null);

  const pending = db.synced.filter((s) => s.state === 'pending');
  const propName = (id: string) => db.properties.find((p) => p.id === id)?.name ?? 'Unknown';

  const importText = (ics: string) => {
    if (!propertyId) return setMsg({ tone: 'bad', text: 'Choose a property first.' });
    const events = parseIcal(ics);
    if (events.length === 0) return setMsg({ tone: 'bad', text: 'No events found. Check that this is an iCal (.ics) calendar.' });
    const known = new Set(db.synced.filter((s) => s.propertyId === propertyId).map((s) => s.uid));
    const fresh = events.filter((e) => !known.has(e.uid));
    const now = new Date().toISOString();
    update((d) => ({
      ...d,
      synced: [
        ...d.synced,
        ...fresh.map((e, i) => ({
          id: `ics_${Date.now().toString(36)}_${i}`,
          propertyId,
          uid: e.uid,
          summary: e.summary,
          checkIn: e.start,
          checkOut: e.end,
          importedAt: now,
          state: 'pending' as const,
          origin: 'file' as const,
        })),
      ],
    }));
    setText('');
    setMsg({ tone: 'good', text: `Imported ${fresh.length} new event(s); ${events.length - fresh.length} already imported.` });
  };

  const overlaps = (s: SyncedEvent) => findConflicts(db.bookings, s).length > 0;

  const setState = (id: string, state: SyncedEvent['state']) => update((d) => ({ ...d, synced: d.synced.map((s) => (s.id === id ? { ...s, state } : s)) }));

  return (
    <div className="page">
      <PageHeader title="Synced bookings" subtitle="Bookings brought in from channel calendars wait here until you review them." />
      <div className="card-grid-3">
        {CHANNELS.map((c) => (
          <div key={c.name} className="card channel">
            <div className="row-between">
              <h2 className="h3">{c.name}</h2>
              <Badge>Not connected</Badge>
            </div>
            <p className="muted small">{c.note}</p>
          </div>
        ))}
        <NightlySyncCard />
      </div>

      <Panel title="Import an iCal file" info="Export the calendar (.ics) from your channel and import it here. Events become pending items; you add the amount when you accept each one.">
        {db.properties.length === 0 ? (
          <EmptyState title="Add a property first" action={<Link className="btn btn-primary" to="/app/properties?new=1">Add a property</Link>}>
            Imported events are matched to a property.
          </EmptyState>
        ) : (
          <div className="import-grid">
            <Field label="Property" htmlFor="ics-prop">
              <select id="ics-prop" className="select" value={propertyId} onChange={(e) => setPropertyId(e.target.value)}>
                {db.properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Calendar file (.ics)" htmlFor="ics-file">
              <input
                id="ics-file"
                type="file"
                accept=".ics,text/calendar"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (file) importText(await file.text());
                  e.target.value = '';
                }}
              />
            </Field>
            <Field label="…or paste calendar text" htmlFor="ics-text">
              <textarea id="ics-text" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="BEGIN:VCALENDAR…" />
            </Field>
            <div>
              <button type="button" className="btn" disabled={!text.trim()} onClick={() => importText(text)}>
                Import pasted text
              </button>
            </div>
            {msg && (
              <p className={msg.tone === 'good' ? 'form-ok' : 'form-error'} role="status">
                {msg.text}
              </p>
            )}
          </div>
        )}
      </Panel>

      <Panel title="Awaiting review" info="Accept an event to turn it into a booking (you'll add the amount), or dismiss it.">
        {pending.length === 0 ? (
          <EmptyState title="Nothing awaiting review">Import a calendar file above to bring in new stays.</EmptyState>
        ) : (
          <TableWrap label="Imported events awaiting review table">
            <table className="table">
              <caption className="sr-only">Imported events awaiting review</caption>
              <thead>
                <tr>
                  <th scope="col">Event</th>
                  <th scope="col">Property</th>
                  <th scope="col">Check-in</th>
                  <th scope="col">Check-out</th>
                  <th scope="col" className="num">Nights</th>
                  <th scope="col"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {pending.map((s) => (
                  <tr key={s.id}>
                    <th scope="row">
                      {s.summary || 'Untitled event'} <Badge tone="info">{s.origin === 'nightly' ? 'Nightly sync' : 'File import'}</Badge>{' '}
                      {s.maybeBlock && <Badge>Looks like a block</Badge>} {overlaps(s) && <Badge tone="warn">Overlaps a booking</Badge>}
                    </th>
                    <td>{propName(s.propertyId)}</td>
                    <td>{formatDate(s.checkIn)}</td>
                    <td>{formatDate(s.checkOut)}</td>
                    <td className="num">{bookingNights(s)}</td>
                    <td className="actions">
                      <button type="button" className="btn btn-sm btn-primary" onClick={() => setAccepting(s)}>
                        Accept<span className="sr-only"> {s.summary}</span>
                      </button>
                      <button type="button" className="btn btn-sm" onClick={() => setState(s.id, 'dismissed')}>
                        Dismiss<span className="sr-only"> {s.summary}</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Panel>

      <Modal title="Accept as booking" open={!!accepting} onClose={() => setAccepting(null)}>
        {accepting && (
          <BookingForm
            db={db}
            submitLabel="Create booking"
            initial={{ propertyId: accepting.propertyId, checkIn: accepting.checkIn, checkOut: accepting.checkOut, notes: accepting.summary, source: 'ical', channel: accepting.channel ?? 'other' }}
            onCancel={() => setAccepting(null)}
            onSave={(b) => {
              update((d) => ({
                ...d,
                bookings: [...d.bookings, b],
                synced: d.synced.map((s) => (s.id === accepting.id ? { ...s, state: 'accepted' } : s)),
              }));
              setAccepting(null);
            }}
          />
        )}
      </Modal>
    </div>
  );
}
