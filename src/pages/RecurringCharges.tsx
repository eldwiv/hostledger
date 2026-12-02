import { useState } from 'react';
import { Field, Modal } from '../components/Modal';
import { PageHeader } from '../components/Panels';
import { Badge, DemoBadge, EmptyState } from '../components/States';
import { useData, useReadyDb } from '../data/DataContext';
import { formatDate } from '../lib/dates';
import { newId } from '../lib/format';
import { nextOccurrence } from '../lib/recurring';
import { CHARGE_CATEGORIES, type Db, type Frequency, type RecurringCharge } from '../lib/types';
import { TableWrap } from '../components/TableWrap';

const FREQ: Record<Frequency, string> = { monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly' };

export function RecurringCharges() {
  const db = useReadyDb();
  const { update, today, money } = useData();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<RecurringCharge | null>(null);
  const propName = (id: string | null) => (id ? (db.properties.find((p) => p.id === id)?.name ?? 'Unknown') : 'Portfolio-wide');
  const monthlyEquivalent = db.recurring
    .filter((r) => r.active)
    .reduce((s, r) => s + r.amount / (r.frequency === 'monthly' ? 1 : r.frequency === 'quarterly' ? 3 : 12), 0);
  const close = () => {
    setAdding(false);
    setEditing(null);
  };

  return (
    <div className="page">
      <PageHeader
        title="Recurring charges"
        subtitle="Fixed costs that repeat. Each occurrence is added to Charges automatically on its date, as unpaid."
      >
        <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
          Add recurring charge
        </button>
      </PageHeader>
      {db.recurring.length === 0 ? (
        <div className="card">
          <EmptyState
            title="No recurring charges"
            action={
              <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
                Add a recurring charge
              </button>
            }
          >
            Set up rent, service charges, internet and other repeating costs once.
          </EmptyState>
        </div>
      ) : (
        <TableWrap label="Recurring charges table" className="card">
          <p className="panel-total">
            <span className="muted">Active, per month (equivalent)</span> <strong>{money(monthlyEquivalent)}</strong>
          </p>
          <table className="table">
            <caption className="sr-only">Recurring charges</caption>
            <thead>
              <tr>
                <th scope="col">Description</th>
                <th scope="col">Category</th>
                <th scope="col">Property</th>
                <th scope="col">Frequency</th>
                <th scope="col" className="num">Amount</th>
                <th scope="col">Next</th>
                <th scope="col">Status</th>
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {db.recurring.map((r) => {
                const next = r.active ? nextOccurrence(r, today) : null;
                return (
                  <tr key={r.id}>
                    <th scope="row">
                      {r.description || r.category} <DemoBadge show={r.source === 'demo'} />
                    </th>
                    <td>{r.category}</td>
                    <td>{propName(r.propertyId)}</td>
                    <td>{FREQ[r.frequency]}</td>
                    <td className="num">{money(r.amount)}</td>
                    <td>{next ? formatDate(next) : '-'}</td>
                    <td>{r.active ? <Badge tone="good">Active</Badge> : <Badge>Paused</Badge>}</td>
                    <td className="actions">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => update((d) => ({ ...d, recurring: d.recurring.map((x) => (x.id === r.id ? { ...x, active: !x.active } : x)) }))}
                      >
                        {r.active ? 'Pause' : 'Resume'}
                        <span className="sr-only"> {r.description || r.category}</span>
                      </button>
                      <button type="button" className="btn btn-sm" onClick={() => setEditing(r)}>
                        Edit<span className="sr-only"> {r.description || r.category}</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => {
                          if (window.confirm('Delete this recurring charge? Charges already generated stay in Charges.'))
                            update((d) => ({ ...d, recurring: d.recurring.filter((x) => x.id !== r.id) }));
                        }}
                      >
                        Delete<span className="sr-only"> {r.description || r.category}</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="muted small table-note">Resuming a paused charge also fills in occurrences missed while it was paused.</p>
        </TableWrap>
      )}
      <Modal title={editing ? 'Edit recurring charge' : 'Add recurring charge'} open={adding || !!editing} onClose={close}>
        <RecurringForm
          db={db}
          today={today}
          initial={editing}
          onCancel={close}
          onSave={(r) => {
            update((d) => ({ ...d, recurring: editing ? d.recurring.map((x) => (x.id === r.id ? r : x)) : [...d.recurring, r] }));
            close();
          }}
        />
      </Modal>
    </div>
  );
}

function RecurringForm({
  db,
  today,
  initial,
  onSave,
  onCancel,
}: {
  db: Db;
  today: string;
  initial: RecurringCharge | null;
  onSave: (r: RecurringCharge) => void;
  onCancel: () => void;
}) {
  const [f, setF] = useState({
    description: initial?.description ?? '',
    category: initial?.category ?? 'Utilities',
    propertyId: initial?.propertyId ?? '',
    amount: initial ? String(initial.amount) : '',
    frequency: initial?.frequency ?? ('monthly' as Frequency),
    startDate: initial?.startDate ?? today,
    endDate: initial?.endDate ?? '',
    dueAfterDays: String(initial?.dueAfterDays ?? 7),
  });
  const [err, setErr] = useState<string | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }));
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const amount = Number(f.amount);
        const due = Number(f.dueAfterDays);
        if (f.amount === '' || !Number.isFinite(amount) || amount < 0) return setErr('Enter an amount of 0 or more.');
        if (!f.startDate) return setErr('Enter a start date.');
        if (f.endDate && f.endDate < f.startDate) return setErr('End date must be after the start date.');
        if (!Number.isInteger(due) || due < 0) return setErr('Days until due must be a whole number, 0 or more.');
        onSave({
          id: initial?.id ?? newId('rec'),
          description: f.description.trim(),
          category: f.category,
          propertyId: f.propertyId || null,
          amount,
          frequency: f.frequency,
          startDate: f.startDate,
          endDate: f.endDate || null,
          dueAfterDays: due,
          active: initial?.active ?? true,
          skippedDates: initial?.skippedDates ?? [],
          source: initial?.source ?? 'manual',
        });
      }}
    >
      <div className="form-grid">
        <Field label="Description" htmlFor="r-desc">
          <input id="r-desc" value={f.description} onChange={(e) => set('description', e.target.value)} />
        </Field>
        <Field label="Category" htmlFor="r-cat">
          <select id="r-cat" className="select" value={f.category} onChange={(e) => set('category', e.target.value)}>
            {CHARGE_CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Property" htmlFor="r-prop">
          <select id="r-prop" className="select" value={f.propertyId} onChange={(e) => set('propertyId', e.target.value)}>
            <option value="">Portfolio-wide</option>
            {db.properties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={`Amount (${db.settings.currency})`} htmlFor="r-amt">
          <input id="r-amt" type="number" min="0" step="any" value={f.amount} onChange={(e) => set('amount', e.target.value)} required />
        </Field>
        <Field label="Frequency" htmlFor="r-freq">
          <select id="r-freq" className="select" value={f.frequency} onChange={(e) => set('frequency', e.target.value as Frequency)}>
            {Object.entries(FREQ).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Days until due" htmlFor="r-due">
          <input id="r-due" type="number" min="0" step="1" value={f.dueAfterDays} onChange={(e) => set('dueAfterDays', e.target.value)} />
        </Field>
        <Field label="First occurrence" htmlFor="r-start" hint="Past dates create past charges, marked unpaid.">
          <input id="r-start" type="date" value={f.startDate} onChange={(e) => set('startDate', e.target.value)} required />
        </Field>
        <Field label="End date (optional)" htmlFor="r-end">
          <input id="r-end" type="date" value={f.endDate} onChange={(e) => set('endDate', e.target.value)} />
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
          Save
        </button>
      </div>
    </form>
  );
}
