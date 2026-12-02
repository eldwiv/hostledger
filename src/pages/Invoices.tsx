import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { DeliveryBadge, InvoiceStatusBadge, invoiceLabel } from '../components/InvoiceBits';
import { PageHeader } from '../components/Panels';
import { EmptyState } from '../components/States';
import { oneOf, useLocalState } from '../components/useLocalState';
import { useData, useReadyDb } from '../data/DataContext';
import { formatDate } from '../lib/dates';
import { balanceDue, invoiceSummary, invoiceTotal, matchesInvoiceSearch, matchesStatusFilter, type StatusFilter } from '../lib/invoices';
import { formatMinor } from '../lib/money';
import { TableWrap } from '../components/TableWrap';

const FILTERS: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: 'All invoices' },
  { value: 'open', label: 'Open (unpaid, partial, overdue)' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'partial', label: 'Partially paid' },
  { value: 'paid', label: 'Paid' },
  { value: 'draft', label: 'Drafts' },
  { value: 'void', label: 'Void' },
];

export function Invoices() {
  const db = useReadyDb();
  const { today } = useData();
  const [filter, setFilter] = useLocalState<StatusFilter>('invoice-filter', 'all', oneOf(FILTERS.map((f) => f.value)));
  const [q, setQ] = useState('');
  const summary = useMemo(() => invoiceSummary(db.invoices, today), [db.invoices, today]);
  const list = useMemo(
    () =>
      db.invoices
        .filter((i) => matchesStatusFilter(i, filter, today) && matchesInvoiceSearch(i, q))
        .sort((a, b) => (a.status === 'draft') === (b.status === 'draft') ? (b.issueDate + b.createdAt).localeCompare(a.issueDate + a.createdAt) : a.status === 'draft' ? -1 : 1),
    [db.invoices, filter, q, today],
  );

  return (
    <div className="page">
      <PageHeader title="Invoices" subtitle="Create, send and track invoices. Payments you record produce receipts.">
        <Link to="/app/invoices/new" className="btn btn-primary">
          New invoice
        </Link>
      </PageHeader>

      {db.invoices.length > 0 && (
        <section aria-labelledby="inv-sum-h">
          <h2 id="inv-sum-h" className="sr-only">
            Invoice summary
          </h2>
          <div className="kpi-grid kpi-grid-4">
            {summary.byCurrency.length === 0 ? (
              <div className="card kpi">
                <h3 className="kpi-label">Outstanding</h3>
                <p className="kpi-value">-</p>
                <p className="muted small">No issued invoices yet.</p>
              </div>
            ) : (
              summary.byCurrency.map((c) => (
                <div key={c.currency} className="card kpi">
                  <h3 className="kpi-label">Outstanding{summary.byCurrency.length > 1 ? ` (${c.currency})` : ''}</h3>
                  <p className="kpi-value">{formatMinor(c.outstanding, c.currency)}</p>
                  <p className="kpi-cmp">
                    {c.overdueCount > 0 ? (
                      <span className="neg strong">
                        {formatMinor(c.overdue, c.currency)} overdue on {c.overdueCount} invoice{c.overdueCount === 1 ? '' : 's'}
                      </span>
                    ) : (
                      <span className="muted">Nothing overdue</span>
                    )}
                  </p>
                </div>
              ))
            )}
            {summary.byCurrency.map((c) => (
              <div key={`r-${c.currency}`} className="card kpi">
                <h3 className="kpi-label">Received, last 30 days{summary.byCurrency.length > 1 ? ` (${c.currency})` : ''}</h3>
                <p className="kpi-value">{formatMinor(c.paidRecently, c.currency)}</p>
              </div>
            ))}
            <div className="card kpi">
              <h3 className="kpi-label">Drafts</h3>
              <p className="kpi-value">{summary.drafts}</p>
              <p className="muted small">Not yet issued or numbered.</p>
            </div>
          </div>
        </section>
      )}

      <div className="filters" role="group" aria-label="Filter invoices">
        <div className="field-inline">
          <label htmlFor="if-status">Status</label>
          <select id="if-status" className="select" value={filter} onChange={(e) => setFilter(e.target.value as StatusFilter)}>
            {FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field-inline">
          <label htmlFor="if-q">Search</label>
          <input id="if-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Number, customer, M-Pesa code, receipt" />
        </div>
      </div>

      {list.length === 0 ? (
        <div className="card">
          <EmptyState
            title={db.invoices.length ? 'No invoices match these filters' : 'No invoices yet'}
            action={
              <Link to="/app/invoices/new" className="btn btn-primary">
                Create an invoice
              </Link>
            }
          >
            {db.invoices.length ? 'Try another status or search.' : 'Invoice a direct guest or client, then record payments as they come in.'}
          </EmptyState>
        </div>
      ) : (
        <TableWrap label="Invoices table" className="card">
          <table className="table">
            <caption className="sr-only">Invoices</caption>
            <thead>
              <tr>
                <th scope="col">Invoice</th>
                <th scope="col">Customer</th>
                <th scope="col">Issued</th>
                <th scope="col">Due</th>
                <th scope="col" className="num">Total</th>
                <th scope="col" className="num">Balance</th>
                <th scope="col">Status</th>
                <th scope="col">Delivery</th>
              </tr>
            </thead>
            <tbody>
              {list.map((i) => (
                <tr key={i.id}>
                  <th scope="row">
                    <Link to={`/app/invoices/${i.id}`}>{invoiceLabel(i)}</Link>
                  </th>
                  <td>{i.customer.name || <span className="muted">No customer yet</span>}</td>
                  <td>{i.status === 'draft' ? '-' : formatDate(i.issueDate)}</td>
                  <td>{formatDate(i.dueDate)}</td>
                  <td className="num">{formatMinor(invoiceTotal(i), i.currency)}</td>
                  <td className="num">{i.status === 'draft' ? '-' : formatMinor(balanceDue(i), i.currency)}</td>
                  <td>
                    <InvoiceStatusBadge inv={i} today={today} />
                  </td>
                  <td>
                    <DeliveryBadge inv={i} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </div>
  );
}
