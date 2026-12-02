import { useState } from 'react';
import { Field, Modal } from '../components/Modal';
import { PageHeader } from '../components/Panels';
import { DemoBadge, EmptyState } from '../components/States';
import { useData, useReadyDb } from '../data/DataContext';
import { formatDate } from '../lib/dates';
import { newId } from '../lib/format';
import { upcomingCheckIns } from '../lib/metrics';
import type { Cleaner } from '../lib/types';
import { TableWrap } from '../components/TableWrap';

export function Cleaners() {
  const db = useReadyDb();
  const { update, today } = useData();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Cleaner | null>(null);
  const upcoming = upcomingCheckIns(db.bookings, today);
  const unassigned = upcoming.filter((b) => !b.cleanerId).length;
  const close = () => {
    setAdding(false);
    setEditing(null);
  };

  return (
    <div className="page">
      <PageHeader title="Cleaners" subtitle="People who turn over your units. Assign them to bookings from the booking form.">
        <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
          Add cleaner
        </button>
      </PageHeader>
      {db.cleaners.length > 0 && unassigned > 0 && (
        <p className="banner banner-warn" role="status">
          {unassigned} arrival(s) in the next 30 days have no cleaner assigned.
        </p>
      )}
      {db.cleaners.length === 0 ? (
        <div className="card">
          <EmptyState
            title="No cleaners yet"
            action={
              <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
                Add a cleaner
              </button>
            }
          >
            Add cleaners so you can see who is turning over each upcoming stay.
          </EmptyState>
        </div>
      ) : (
        <TableWrap label="Cleaners table" className="card">
          <table className="table">
            <caption className="sr-only">Cleaners</caption>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Phone</th>
                <th scope="col">Email</th>
                <th scope="col" className="num">Upcoming (30 days)</th>
                <th scope="col">Next arrival</th>
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {db.cleaners.map((c) => {
                const mine = upcoming.filter((b) => b.cleanerId === c.id);
                return (
                  <tr key={c.id}>
                    <th scope="row">
                      {c.name} <DemoBadge show={c.source === 'demo'} />
                      {c.notes && <span className="muted small block">{c.notes}</span>}
                    </th>
                    <td>{c.phone ? <a href={`tel:${c.phone}`}>{c.phone}</a> : '-'}</td>
                    <td>{c.email ? <a href={`mailto:${c.email}`}>{c.email}</a> : '-'}</td>
                    <td className="num">{mine.length}</td>
                    <td>{mine[0] ? formatDate(mine[0].checkIn) : '-'}</td>
                    <td className="actions">
                      <button type="button" className="btn btn-sm" onClick={() => setEditing(c)}>
                        Edit<span className="sr-only"> {c.name}</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => {
                          if (!window.confirm(`Delete ${c.name}? They will be unassigned from bookings.`)) return;
                          update((d) => ({
                            ...d,
                            cleaners: d.cleaners.filter((x) => x.id !== c.id),
                            bookings: d.bookings.map((b) => (b.cleanerId === c.id ? { ...b, cleanerId: null } : b)),
                          }));
                        }}
                      >
                        Delete<span className="sr-only"> {c.name}</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      )}
      <Modal title={editing ? 'Edit cleaner' : 'Add cleaner'} open={adding || !!editing} onClose={close}>
        <CleanerForm
          initial={editing}
          onCancel={close}
          onSave={(c) => {
            update((d) => ({ ...d, cleaners: editing ? d.cleaners.map((x) => (x.id === c.id ? c : x)) : [...d.cleaners, c] }));
            close();
          }}
        />
      </Modal>
    </div>
  );
}

function CleanerForm({ initial, onSave, onCancel }: { initial: Cleaner | null; onSave: (c: Cleaner) => void; onCancel: () => void }) {
  const [f, setF] = useState({ name: initial?.name ?? '', phone: initial?.phone ?? '', email: initial?.email ?? '', notes: initial?.notes ?? '' });
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!f.name.trim()) return;
        onSave({ id: initial?.id ?? newId('cln'), ...f, name: f.name.trim(), source: initial?.source ?? 'manual' });
      }}
    >
      <Field label="Name" htmlFor="cl-name">
        <input id="cl-name" value={f.name} onChange={(e) => set('name', e.target.value)} required autoFocus />
      </Field>
      <div className="form-grid">
        <Field label="Phone" htmlFor="cl-phone">
          <input id="cl-phone" type="tel" value={f.phone} onChange={(e) => set('phone', e.target.value)} />
        </Field>
        <Field label="Email" htmlFor="cl-email">
          <input id="cl-email" type="email" value={f.email} onChange={(e) => set('email', e.target.value)} />
        </Field>
      </div>
      <Field label="Notes" htmlFor="cl-notes">
        <textarea id="cl-notes" rows={2} value={f.notes} onChange={(e) => set('notes', e.target.value)} />
      </Field>
      <div className="form-actions">
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary">
          Save cleaner
        </button>
      </div>
    </form>
  );
}
