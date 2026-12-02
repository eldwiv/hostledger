import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Field, Modal } from '../components/Modal';
import { PageHeader } from '../components/Panels';
import { DemoBadge, EmptyState } from '../components/States';
import { useData, useReadyDb } from '../data/DataContext';
import { addMonths, formatDate, startOfMonth } from '../lib/dates';
import { newId, formatPct } from '../lib/format';
import { computeKpis } from '../lib/metrics';
import type { Property } from '../lib/types';

export function useNewParam(): [boolean, () => void] {
  const [params, setParams] = useSearchParams();
  const isNew = params.get('new') === '1';
  return [
    isNew,
    () => {
      params.delete('new');
      setParams(params, { replace: true });
    },
  ];
}

export function Properties() {
  const db = useReadyDb();
  const { update, today, money, loadDemo } = useData();
  const [isNew, clearNew] = useNewParam();
  const [editing, setEditing] = useState<Property | null>(null);
  const [adding, setAdding] = useState(isNew);
  const month = useMemo(() => ({ start: startOfMonth(today), end: addMonths(startOfMonth(today), 1) }), [today]);

  const rows = useMemo(
    () => db.properties.map((p) => ({ p, k: computeKpis(db, month, { propertyId: p.id, today }), count: db.bookings.filter((b) => b.propertyId === p.id).length })),
    [db, month, today],
  );

  const close = () => {
    setAdding(false);
    setEditing(null);
    clearNew();
  };

  const remove = (p: Property) => {
    const n = db.bookings.filter((b) => b.propertyId === p.id).length;
    if (!window.confirm(`Delete “${p.name}” and its ${n} booking(s)? Charges assigned to it become portfolio-wide.`)) return;
    update((d) => ({
      ...d,
      properties: d.properties.filter((x) => x.id !== p.id),
      bookings: d.bookings.filter((b) => b.propertyId !== p.id),
      synced: d.synced.filter((s) => s.propertyId !== p.id),
      charges: d.charges.map((c) => (c.propertyId === p.id ? { ...c, propertyId: null } : c)),
      recurring: d.recurring.map((c) => (c.propertyId === p.id ? { ...c, propertyId: null } : c)),
    }));
  };

  return (
    <div className="page">
      <PageHeader title="Properties" subtitle="Your rental units, with this month's estimated profit and tax for each.">
        <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
          Add property
        </button>
      </PageHeader>
      {rows.length === 0 ? (
        <div className="card">
          <EmptyState
            title="No properties yet"
            action={
              <div className="row-gap">
                <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
                  Add a property
                </button>
                <button type="button" className="btn" onClick={loadDemo}>
                  Load demo data
                </button>
              </div>
            }
          >
            Add each unit you rent out so bookings and charges can be assigned to it.
          </EmptyState>
        </div>
      ) : (
        <div className="card table-wrap">
          <table className="table">
            <caption className="sr-only">Properties</caption>
            <thead>
              <tr>
                <th scope="col">Property</th>
                <th scope="col">Listed since</th>
                <th scope="col" className="num">Bookings</th>
                <th scope="col" className="num">Booked (this month)</th>
                <th scope="col" className="num">Received (this month)</th>
                <th scope="col" className="num">Occupancy</th>
                <th scope="col" className="num">Profit (received)</th>
                <th scope="col" className="num">Profit (booked)</th>
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ p, k, count }) => (
                <tr key={p.id}>
                  <th scope="row">
                    <span className="strong">{p.name}</span> <DemoBadge show={p.source === 'demo'} />
                    {p.location && <span className="muted small block">{p.location}</span>}
                  </th>
                  <td>{p.listedSince ? formatDate(p.listedSince) : '-'}</td>
                  <td className="num">{count}</td>
                  <td className="num">{money(k.grossRevenue)}</td>
                  <td className="num">{money(k.received)}</td>
                  <td className="num">{formatPct(k.occupancy)}</td>
                  <td className={`num strong${k.profitFromReceived < 0 ? ' neg' : ''}`}>{money(k.profitFromReceived)}</td>
                  <td className={`num${k.netProfit < 0 ? ' neg' : ''}`}>{money(k.netProfit)}</td>
                  <td className="actions">
                    <Link className="btn btn-sm" to={`/app/properties/${p.id}/statement`} aria-label={`Statement for ${p.name}`}>
                      Statement
                    </Link>
                    <button type="button" className="btn btn-sm" onClick={() => setEditing(p)} aria-label={`Edit ${p.name}`}>
                      Edit
                    </button>
                    <button type="button" className="btn btn-sm btn-danger" onClick={() => remove(p)} aria-label={`Delete ${p.name}`}>
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small table-note">
            “This month” is the full calendar month. Booked = totals for stays this month (including confirmed future stays); Received = payments
            received this month. Profit = that amount − this property's charges − estimated tax on it. Tax is an estimate from your Settings rate, not
            tax advice.
          </p>
        </div>
      )}
      <Modal title={editing ? 'Edit property' : 'Add property'} open={adding || !!editing} onClose={close}>
        <PropertyForm
          initial={editing}
          onCancel={close}
          onSave={(p) => {
            update((d) => ({
              ...d,
              properties: editing ? d.properties.map((x) => (x.id === p.id ? p : x)) : [...d.properties, p],
            }));
            close();
          }}
        />
      </Modal>
    </div>
  );
}

function PropertyForm({ initial, onSave, onCancel }: { initial: Property | null; onSave: (p: Property) => void; onCancel: () => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [location, setLocation] = useState(initial?.location ?? '');
  const [listedSince, setListedSince] = useState(initial?.listedSince ?? '');
  const [syncKey, setSyncKey] = useState(initial?.syncKey ?? '');
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        onSave({
          id: initial?.id ?? newId('prop'),
          name: name.trim(),
          location: location.trim(),
          listedSince: listedSince || null,
          syncKey: syncKey.trim().toLowerCase() || undefined,
          source: initial?.source ?? 'manual',
        });
      }}
    >
      <Field label="Name" htmlFor="p-name">
        <input id="p-name" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
      </Field>
      <Field label="Location (optional)" htmlFor="p-loc">
        <input id="p-loc" value={location} onChange={(e) => setLocation(e.target.value)} />
      </Field>
      <Field label="Listed since (optional)" htmlFor="p-since" hint="Nights before this date don't count as available when calculating occupancy.">
        <input id="p-since" type="date" value={listedSince} onChange={(e) => setListedSince(e.target.value)} />
      </Field>
      <Field label="Sync key (optional)" htmlFor="p-sync" hint={`Must match the "key" of this unit's calendars in the ICAL_FEEDS secret, e.g. "unit-a".`}>
        <input id="p-sync" value={syncKey} onChange={(e) => setSyncKey(e.target.value)} autoComplete="off" />
      </Field>
      <div className="form-actions">
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary">
          Save property
        </button>
      </div>
    </form>
  );
}
