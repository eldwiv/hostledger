import { useMemo, useState } from 'react';
import { Field, Modal } from '../components/Modal';
import { PageHeader } from '../components/Panels';
import { Badge, DemoBadge, EmptyState } from '../components/States';
import { useData, useReadyDb } from '../data/DataContext';
import { addDays, formatDate } from '../lib/dates';
import { newId } from '../lib/format';
import { CHARGE_CATEGORIES, type Charge, type Db } from '../lib/types';
import { useNewParam } from './Properties';
import { TableWrap } from '../components/TableWrap';

export function chargeStatus(c: Charge, today: string) {
  if (c.paid) return <Badge tone="good">Paid</Badge>;
  if (c.dueDate < today) return <Badge tone="bad">Overdue</Badge>;
  return <Badge tone="warn">Unpaid</Badge>;
}

export function Charges() {
  const db = useReadyDb();
  const { update, today, money } = useData();
  const [isNew, clearNew] = useNewParam();
  const [adding, setAdding] = useState(isNew);
  const [editing, setEditing] = useState<Charge | null>(null);
  const [status, setStatus] = useState<'all' | 'unpaid' | 'overdue' | 'paid'>('all');
  const [category, setCategory] = useState('all');
  const [property, setProperty] = useState('all');

  const list = useMemo(
    () =>
      db.charges
        .filter((c) => (status === 'paid' ? c.paid : status === 'unpaid' ? !c.paid : status === 'overdue' ? !c.paid && c.dueDate < today : true))
        .filter((c) => category === 'all' || c.category === category)
        .filter((c) => property === 'all' || (property === 'none' ? c.propertyId === null : c.propertyId === property))
        .sort((a, b) => (a.date < b.date ? 1 : -1)),
    [db.charges, status, category, property, today],
  );
  const total = list.reduce((s, c) => s + c.amount, 0);
  const propName = (id: string | null) => (id ? (db.properties.find((p) => p.id === id)?.name ?? 'Unknown') : 'Portfolio-wide');
  const close = () => {
    setAdding(false);
    setEditing(null);
    clearNew();
  };

  const remove = (c: Charge) => {
    if (!window.confirm(c.recurringId ? 'Delete this occurrence? It will not be regenerated.' : 'Delete this charge?')) return;
    update((d) => ({
      ...d,
      charges: d.charges.filter((x) => x.id !== c.id),
      recurring: c.recurringId ? d.recurring.map((r) => (r.id === c.recurringId ? { ...r, skippedDates: [...r.skippedDates, c.date] } : r)) : d.recurring,
    }));
  };

  return (
    <div className="page">
      <PageHeader title="Charges" subtitle="One-off costs, plus occurrences generated from your recurring charges.">
        <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
          Add charge
        </button>
      </PageHeader>
      <div className="filters" role="group" aria-label="Filter charges">
        <div className="field-inline">
          <label htmlFor="cf-status">Status</label>
          <select id="cf-status" className="select" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="all">All</option>
            <option value="unpaid">Unpaid</option>
            <option value="overdue">Overdue</option>
            <option value="paid">Paid</option>
          </select>
        </div>
        <div className="field-inline">
          <label htmlFor="cf-cat">Category</label>
          <select id="cf-cat" className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="all">All categories</option>
            {CHARGE_CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>
        <div className="field-inline">
          <label htmlFor="cf-prop">Property</label>
          <select id="cf-prop" className="select" value={property} onChange={(e) => setProperty(e.target.value)}>
            <option value="all">All</option>
            <option value="none">Portfolio-wide</option>
            {db.properties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <p className="filters-total">
          <span className="muted">Total shown</span> <strong>{money(total)}</strong>
        </p>
      </div>
      {list.length === 0 ? (
        <div className="card">
          <EmptyState
            title={db.charges.length ? 'No charges match these filters' : 'No charges yet'}
            action={
              <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
                Add a charge
              </button>
            }
          >
            {db.charges.length ? 'Try a different filter.' : 'Record cleaning, utilities, repairs and other costs.'}
          </EmptyState>
        </div>
      ) : (
        <TableWrap label="Charges table" className="card">
          <table className="table">
            <caption className="sr-only">Charges</caption>
            <thead>
              <tr>
                <th scope="col">Description</th>
                <th scope="col">Category</th>
                <th scope="col">Property</th>
                <th scope="col">Date</th>
                <th scope="col">Due</th>
                <th scope="col" className="num">Amount</th>
                <th scope="col">Type</th>
                <th scope="col">Status</th>
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id}>
                  <th scope="row">
                    {c.description || c.category} <DemoBadge show={c.source === 'demo'} />
                  </th>
                  <td>{c.category}</td>
                  <td>{propName(c.propertyId)}</td>
                  <td>{formatDate(c.date)}</td>
                  <td>{formatDate(c.dueDate)}</td>
                  <td className="num">{money(c.amount)}</td>
                  <td>{c.recurringId ? 'Recurring' : 'One-off'}</td>
                  <td>{chargeStatus(c, today)}</td>
                  <td className="actions">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => update((d) => ({ ...d, charges: d.charges.map((x) => (x.id === c.id ? { ...x, paid: !x.paid } : x)) }))}
                    >
                      {c.paid ? 'Mark unpaid' : 'Mark paid'}
                      <span className="sr-only">: {c.description || c.category}</span>
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => setEditing(c)}>
                      Edit<span className="sr-only"> {c.description || c.category}</span>
                    </button>
                    <button type="button" className="btn btn-sm btn-danger" onClick={() => remove(c)}>
                      Delete<span className="sr-only"> {c.description || c.category}</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      <Modal title={editing ? 'Edit charge' : 'Add charge'} open={adding || !!editing} onClose={close}>
        <ChargeForm
          db={db}
          today={today}
          initial={editing}
          onCancel={close}
          onSave={(c) => {
            update((d) => ({ ...d, charges: editing ? d.charges.map((x) => (x.id === c.id ? c : x)) : [...d.charges, c] }));
            close();
          }}
        />
      </Modal>
    </div>
  );
}

function ChargeForm({ db, today, initial, onSave, onCancel }: { db: Db; today: string; initial: Charge | null; onSave: (c: Charge) => void; onCancel: () => void }) {
  const [f, setF] = useState({
    propertyId: initial?.propertyId ?? '',
    category: initial?.category ?? 'Cleaning',
    description: initial?.description ?? '',
    amount: initial ? String(initial.amount) : '',
    date: initial?.date ?? today,
    dueDate: initial?.dueDate ?? addDays(today, 14),
    paid: initial?.paid ?? false,
  });
  const [err, setErr] = useState<string | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }));
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const amount = Number(f.amount);
        if (f.amount === '' || !Number.isFinite(amount) || amount < 0) return setErr('Enter an amount of 0 or more.');
        if (!f.date || !f.dueDate) return setErr('Enter the date and due date.');
        onSave({
          id: initial?.id ?? newId('chg'),
          propertyId: f.propertyId || null,
          category: f.category,
          description: f.description.trim(),
          amount,
          date: f.date,
          dueDate: f.dueDate,
          paid: f.paid,
          recurringId: initial?.recurringId ?? null,
          source: initial?.source ?? 'manual',
        });
      }}
    >
      <div className="form-grid">
        <Field label="Description" htmlFor="c-desc">
          <input id="c-desc" value={f.description} onChange={(e) => set('description', e.target.value)} />
        </Field>
        <Field label="Category" htmlFor="c-cat" hint={f.category === 'Tax payment' ? 'Tax payments reduce estimated tax due; they are not operating costs.' : undefined}>
          <select id="c-cat" className="select" value={f.category} onChange={(e) => set('category', e.target.value)}>
            {CHARGE_CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Property" htmlFor="c-prop">
          <select id="c-prop" className="select" value={f.propertyId} onChange={(e) => set('propertyId', e.target.value)}>
            <option value="">Portfolio-wide</option>
            {db.properties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={`Amount (${db.settings.currency})`} htmlFor="c-amt">
          <input id="c-amt" type="number" min="0" step="any" inputMode="decimal" value={f.amount} onChange={(e) => set('amount', e.target.value)} required />
        </Field>
        <Field label="Date incurred" htmlFor="c-date">
          <input id="c-date" type="date" value={f.date} onChange={(e) => set('date', e.target.value)} required />
        </Field>
        <Field label="Due date" htmlFor="c-due">
          <input id="c-due" type="date" value={f.dueDate} onChange={(e) => set('dueDate', e.target.value)} required />
        </Field>
      </div>
      <div className="checkbox">
        <input id="c-paid" type="checkbox" checked={f.paid} onChange={(e) => set('paid', e.target.checked)} />
        <label htmlFor="c-paid">Already paid</label>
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
          Save charge
        </button>
      </div>
    </form>
  );
}
