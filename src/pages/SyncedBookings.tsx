import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Field, Modal } from '../components/Modal';
import { PageHeader, Panel } from '../components/Panels';
import { Badge, EmptyState } from '../components/States';
import { useData, useReadyDb } from '../data/DataContext';
import { formatDate, overlapDays } from '../lib/dates';
import { parseIcal } from '../lib/ical';
import { bookingNights } from '../lib/metrics';
import type { SyncedEvent } from '../lib/types';
import { BookingForm } from './Bookings';

const CHANNELS = [
  { name: 'Airbnb', note: 'No Airbnb API connection exists in this app.' },
  { name: 'Booking.com', note: 'No Booking.com connection exists in this app.' },
  { name: 'iCal URL (live)', note: 'Live calendar URLs need a server to fetch them; not built yet. Use file import below.' },
];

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
        })),
      ],
    }));
    setText('');
    setMsg({ tone: 'good', text: `Imported ${fresh.length} new event(s); ${events.length - fresh.length} already imported.` });
  };

  const overlaps = (s: SyncedEvent) =>
    db.bookings.some((b) => b.propertyId === s.propertyId && b.status === 'confirmed' && overlapDays(b.checkIn, b.checkOut, s.checkIn, s.checkOut) > 0);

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
          <div className="table-wrap">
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
                      {s.summary || 'Untitled event'} {overlaps(s) && <Badge tone="warn">Overlaps a booking</Badge>}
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
          </div>
        )}
      </Panel>

      <Modal title="Accept as booking" open={!!accepting} onClose={() => setAccepting(null)}>
        {accepting && (
          <BookingForm
            db={db}
            submitLabel="Create booking"
            initial={{ propertyId: accepting.propertyId, checkIn: accepting.checkIn, checkOut: accepting.checkOut, notes: accepting.summary, source: 'ical', channel: 'other' }}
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
