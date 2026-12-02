import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Field } from '../components/Modal';
import { PageHeader } from '../components/Panels';
import { EmptyState } from '../components/States';
import { useData, useReadyDb } from '../data/DataContext';
import { addDays, formatDate } from '../lib/dates';
import { CURRENCIES, newId } from '../lib/format';
import { invoiceTotal, newDraft } from '../lib/invoices';
import { bookingNights } from '../lib/metrics';
import { formatMinor, formatMinorPlain, lineTotal, minorDigits, minorToInput, parseMoney } from '../lib/money';
import type { Db, Invoice, InvoiceLine } from '../lib/types';

/** Draft from a booking: guest as customer, the stay as one line. */
function draftFromBooking(db: Db, bookingId: string, today: string, at: string): Invoice | null {
  const b = db.bookings.find((x) => x.id === bookingId);
  if (!b) return null;
  const d = newDraft(db, newId('inv'), today, at, newId('ln'));
  const p = db.properties.find((x) => x.id === b.propertyId);
  const n = bookingNights(b);
  const minor = Math.round(b.amount * 10 ** minorDigits(d.currency));
  return {
    ...d,
    customer: { ...d.customer, name: b.guestName },
    propertyId: b.propertyId,
    bookingId: b.id,
    lines: [
      {
        id: d.lines[0].id,
        description: `${p?.name ?? 'Stay'}: ${n} night${n === 1 ? '' : 's'}, ${formatDate(b.checkIn)} to ${formatDate(b.checkOut)}`,
        quantity: 1,
        unitPrice: minor,
      },
    ],
  };
}

export function InvoiceEditor() {
  const db = useReadyDb();
  const { today, update } = useData();
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();

  const existing = id ? db.invoices.find((i) => i.id === id) : undefined;
  const [draft, setDraft] = useState<Invoice>(() => {
    if (existing) return existing;
    const at = new Date().toISOString();
    const fromBooking = params.get('booking') ? draftFromBooking(db, params.get('booking')!, today, at) : null;
    return fromBooking ?? newDraft(db, newId('inv'), today, at, newId('ln'));
  });
  // Text of money/quantity inputs, kept separately so partial input like "12." isn't lost.
  const [priceText, setPriceText] = useState<Record<string, string>>(() =>
    Object.fromEntries(draft.lines.map((l) => [l.id, l.unitPrice ? minorToInput(l.unitPrice, draft.currency) : ''])),
  );
  const [qtyText, setQtyText] = useState<Record<string, string>>(() => Object.fromEntries(draft.lines.map((l) => [l.id, String(l.quantity)])));
  const [saved, setSaved] = useState<'idle' | 'saved'>('idle');
  const persisted = useRef(!!existing);

  useEffect(() => {
    const target = location.hash.slice(1);
    if (target) document.getElementById(target)?.focus();
  }, [location.hash]);

  const customers = useMemo(() => {
    const seen = new Map<string, Invoice['customer']>();
    for (const i of [...db.invoices].reverse()) if (i.customer.name.trim() && !seen.has(i.customer.name.trim().toLowerCase())) seen.set(i.customer.name.trim().toLowerCase(), i.customer);
    return [...seen.values()];
  }, [db.invoices]);

  if (id && !existing) {
    return (
      <div className="page">
        <PageHeader title="Invoice" />
        <div className="card">
          <EmptyState title="Invoice not found" action={<Link className="btn btn-primary" to="/app/invoices">Back to invoices</Link>}>
            It may have been deleted.
          </EmptyState>
        </div>
      </div>
    );
  }
  if (existing && existing.status !== 'draft') {
    return (
      <div className="page">
        <PageHeader title={`Invoice ${existing.number}`} />
        <div className="card">
          <EmptyState title="Issued invoices can't be edited" action={<Link className="btn btn-primary" to={`/app/invoices/${existing.id}`}>Open invoice</Link>}>
            To correct it, void it with a reason and create a new invoice.
          </EmptyState>
        </div>
      </div>
    );
  }

  /** Saves every change. A new draft is only stored once something is entered. */
  const save = (next: Invoice) => {
    setDraft(next);
    update((d) => ({
      ...d,
      invoices: d.invoices.some((i) => i.id === next.id) ? d.invoices.map((i) => (i.id === next.id ? next : i)) : [...d.invoices, next],
    }));
    if (!persisted.current) {
      persisted.current = true;
      navigate(`/app/invoices/${next.id}/edit`, { replace: true });
    }
    setSaved('saved');
  };
  const set = <K extends keyof Invoice>(k: K, v: Invoice[K]) => save({ ...draft, [k]: v });
  const setCustomer = (k: keyof Invoice['customer'], v: string) => save({ ...draft, customer: { ...draft.customer, [k]: v } });
  const setLine = (lineId: string, patch: Partial<InvoiceLine>) => save({ ...draft, lines: draft.lines.map((l) => (l.id === lineId ? { ...l, ...patch } : l)) });
  const moveLine = (i: number, dir: -1 | 1) => {
    const lines = [...draft.lines];
    const j = i + dir;
    if (j < 0 || j >= lines.length) return;
    [lines[i], lines[j]] = [lines[j], lines[i]];
    save({ ...draft, lines });
    setTimeout(() => document.getElementById(`line-${lines[j].id}-${dir < 0 ? 'up' : 'down'}`)?.focus(), 0);
  };
  const addLine = () => {
    const l: InvoiceLine = { id: newId('ln'), description: '', quantity: 1, unitPrice: 0 };
    setQtyText((t) => ({ ...t, [l.id]: '1' }));
    setPriceText((t) => ({ ...t, [l.id]: '' }));
    save({ ...draft, lines: [...draft.lines, l] });
    setTimeout(() => document.getElementById(`line-${l.id}-description`)?.focus(), 0);
  };
  const removeLine = (lineId: string) => {
    const idx = draft.lines.findIndex((l) => l.id === lineId);
    const lines = draft.lines.filter((l) => l.id !== lineId);
    save({ ...draft, lines });
    const next = lines[Math.min(idx, lines.length - 1)];
    setTimeout(() => document.getElementById(next ? `line-${next.id}-description` : 'add-line')?.focus(), 0);
  };
  const total = invoiceTotal({ lines: draft.lines.map((l) => ({ ...l, unitPrice: Math.max(0, l.unitPrice), quantity: Math.max(0, l.quantity) })) });

  return (
    <div className="page invoice-editor">
      <PageHeader
        title={persisted.current ? 'Edit draft invoice' : 'New invoice'}
        subtitle={
          <span role="status" aria-live="polite">
            {saved === 'saved' ? 'Draft saved automatically.' : 'Drafts save automatically as you type. The number is assigned when you issue.'}
          </span>
        }
      >
        <Link to="/app/invoices" className="btn">
          Back to list
        </Link>
        {persisted.current && (
          <Link to={`/app/invoices/${draft.id}`} className="btn btn-primary">
            Review & issue
          </Link>
        )}
      </PageHeader>

      <div className="editor-grid">
        <section className="card panel inv-section" aria-labelledby="ed-cust">
          <h2 id="ed-cust" className="inv-bar">Bill to</h2>
          {customers.length > 0 && (
            <Field label="Fill from a previous customer" htmlFor="customer-pick">
              <select
                id="customer-pick"
                className="select"
                value=""
                onChange={(e) => {
                  const c = customers[Number(e.target.value)];
                  if (c) save({ ...draft, customer: { ...c } });
                }}
              >
                <option value="">Choose…</option>
                {customers.map((c, i) => (
                  <option key={i} value={i}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Customer name (required)" htmlFor="customer-name">
            <input id="customer-name" value={draft.customer.name} onChange={(e) => setCustomer('name', e.target.value)} autoComplete="off" />
          </Field>
          <div className="form-grid">
            <Field label="Email" htmlFor="customer-email">
              <input id="customer-email" type="email" value={draft.customer.email} onChange={(e) => setCustomer('email', e.target.value)} autoComplete="off" />
            </Field>
            <Field label="Phone (with country code)" htmlFor="customer-phone" hint="e.g. +254 7xx xxx xxx. Used for WhatsApp.">
              <input id="customer-phone" type="tel" value={draft.customer.phone} onChange={(e) => setCustomer('phone', e.target.value)} autoComplete="off" />
            </Field>
          </div>
          <Field label="Address" htmlFor="customer-address">
            <textarea id="customer-address" rows={2} value={draft.customer.address} onChange={(e) => setCustomer('address', e.target.value)} />
          </Field>
        </section>

        <section className="card panel inv-section" aria-labelledby="ed-det">
          <h2 id="ed-det" className="inv-bar">Details</h2>
          <div className="form-grid">
            <Field label="Issue date" htmlFor="issue-date">
              <input id="issue-date" type="date" value={draft.issueDate} onChange={(e) => set('issueDate', e.target.value)} />
            </Field>
            <Field label="Due date" htmlFor="due-date" hint={`Default: ${db.settings.invoice.termsDays} days after issue.`}>
              <input id="due-date" type="date" value={draft.dueDate} onChange={(e) => set('dueDate', e.target.value)} />
            </Field>
            <Field label="Currency" htmlFor="currency" hint="Amounts are not converted.">
              <select
                id="currency"
                className="select"
                value={draft.currency}
                onChange={(e) => {
                  const cur = e.target.value;
                  // Re-read prices in the new currency's decimals.
                  const lines = draft.lines.map((l) => ({ ...l, unitPrice: parseMoney(priceText[l.id] ?? '', cur) ?? (priceText[l.id] ? -1 : 0) }));
                  save({ ...draft, currency: cur, lines });
                }}
              >
                {CURRENCIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
            <Field label="Property (optional)" htmlFor="inv-prop">
              <select id="inv-prop" className="select" value={draft.propertyId ?? ''} onChange={(e) => set('propertyId', e.target.value || null)}>
                <option value="">None</option>
                {db.properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => set('dueDate', addDays(draft.issueDate, db.settings.invoice.termsDays))}>
            Reset due date to terms
          </button>
        </section>
      </div>

      <section className="card panel inv-section" aria-labelledby="ed-lines">
        <h2 id="ed-lines" className="inv-bar">Line items</h2>
        <div className="table-wrap">
          <table className="table lines-table">
            <caption className="sr-only">Line items. Use the move buttons to reorder.</caption>
            <thead>
              <tr>
                <th scope="col">Description</th>
                <th scope="col" className="num">Qty</th>
                <th scope="col" className="num">Unit price ({draft.currency})</th>
                <th scope="col" className="num">Amount ({draft.currency})</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {draft.lines.map((l, i) => (
                <tr key={l.id}>
                  <td>
                    <label className="sr-only" htmlFor={`line-${l.id}-description`}>
                      Line {i + 1} description
                    </label>
                    <input id={`line-${l.id}-description`} value={l.description} onChange={(e) => setLine(l.id, { description: e.target.value })} />
                  </td>
                  <td className="num">
                    <label className="sr-only" htmlFor={`line-${l.id}-quantity`}>
                      Line {i + 1} quantity
                    </label>
                    <input
                      id={`line-${l.id}-quantity`}
                      className="input-qty"
                      inputMode="decimal"
                      value={qtyText[l.id] ?? String(l.quantity)}
                      onChange={(e) => {
                        setQtyText((t) => ({ ...t, [l.id]: e.target.value }));
                        const v = Number(e.target.value.replace(',', '.'));
                        setLine(l.id, { quantity: e.target.value.trim() && Number.isFinite(v) ? v : 0 });
                      }}
                    />
                  </td>
                  <td className="num">
                    <label className="sr-only" htmlFor={`line-${l.id}-price`}>
                      Line {i + 1} unit price
                    </label>
                    <input
                      id={`line-${l.id}-price`}
                      className="input-money"
                      inputMode="decimal"
                      value={priceText[l.id] ?? ''}
                      aria-invalid={l.unitPrice < 0 || undefined}
                      onChange={(e) => {
                        setPriceText((t) => ({ ...t, [l.id]: e.target.value }));
                        setLine(l.id, { unitPrice: e.target.value.trim() === '' ? 0 : (parseMoney(e.target.value, draft.currency) ?? -1) });
                      }}
                    />
                  </td>
                  <td className="num">{l.unitPrice >= 0 && l.quantity > 0 ? formatMinorPlain(lineTotal(l.quantity, l.unitPrice), draft.currency) : '-'}</td>
                  <td className="actions">
                    <button type="button" id={`line-${l.id}-up`} className="btn btn-xs" disabled={i === 0} onClick={() => moveLine(i, -1)} aria-label={`Move line ${i + 1} up`}>
                      ↑
                    </button>
                    <button
                      type="button"
                      id={`line-${l.id}-down`}
                      className="btn btn-xs"
                      disabled={i === draft.lines.length - 1}
                      onClick={() => moveLine(i, 1)}
                      aria-label={`Move line ${i + 1} down`}
                    >
                      ↓
                    </button>
                    <button type="button" className="btn btn-xs btn-danger" onClick={() => removeLine(l.id)} aria-label={`Remove line ${i + 1}`}>
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="row-between">
          <button type="button" id="add-line" className="btn" onClick={addLine}>
            Add line
          </button>
          <p className="panel-total" aria-live="polite">
            <span className="muted">Total</span> <strong>{formatMinor(total, draft.currency)}</strong>
          </p>
        </div>
      </section>

      <div className="editor-grid">
        <section className="card panel inv-section" aria-labelledby="ed-pay">
          <h2 id="ed-pay" className="inv-bar">How to pay</h2>
          <Field label="Payment instructions" htmlFor="pay-instructions" hint="Defaults come from Settings → Invoices.">
            <textarea id="pay-instructions" rows={3} value={draft.paymentInstructions} onChange={(e) => set('paymentInstructions', e.target.value)} />
          </Field>
        </section>
        <section className="card panel inv-section" aria-labelledby="ed-notes">
          <h2 id="ed-notes" className="inv-bar">Notes</h2>
          <Field label="Notes for the customer" htmlFor="inv-notes">
            <textarea id="inv-notes" rows={3} value={draft.notes} onChange={(e) => set('notes', e.target.value)} />
          </Field>
        </section>
      </div>
      {!persisted.current && <p className="muted small">Nothing is saved until you type something.</p>}
    </div>
  );
}
