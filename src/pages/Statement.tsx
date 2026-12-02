import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { PageHeader } from '../components/Panels';
import { Badge, EmptyState } from '../components/States';
import { useData, useReadyDb } from '../data/DataContext';
import { addDays, addMonths, formatDate, iso, parts, startOfMonth } from '../lib/dates';
import { formatNumber, formatPct } from '../lib/format';
import { CHANNEL_LABEL } from '../lib/labels';
import { balanceDue, paymentStatusLabel } from '../lib/bookingPayments';
import { propertyStatement } from '../lib/statement';

type Preset = { key: string; label: string; from: string; to: string };

function presets(today: string): Preset[] {
  const som = startOfMonth(today);
  const y = parts(today).y;
  return [
    { key: 'lastMonth', label: 'Last month', from: addMonths(som, -1), to: addDays(som, -1) },
    { key: 'thisMonth', label: 'This month (to date)', from: som, to: today },
    { key: 'ytd', label: 'Year to date', from: iso(y, 1, 1), to: today },
    { key: 'lastYear', label: 'Last year', from: iso(y - 1, 1, 1), to: iso(y - 1, 12, 31) },
  ];
}

const isDate = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

/**
 * Per-property statement for a chosen period. Layout is our own design (not from the reference).
 * Print styles hide the app chrome, so the browser's "Save as PDF" gives a clean document.
 */
export function Statement() {
  const db = useReadyDb();
  const { today, money } = useData();
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const ps = useMemo(() => presets(today), [today]);
  const from = isDate(params.get('from')) ? params.get('from')! : ps[0].from;
  const to = isDate(params.get('to')) ? params.get('to')! : ps[0].to;
  const [err, setErr] = useState<string | null>(null);
  const valid = to >= from;
  const st = useMemo(() => (valid ? propertyStatement(db, id, { start: from, end: addDays(to, 1) }, today) : null), [db, id, from, to, valid, today]);
  const property = db.properties.find((p) => p.id === id);

  const setRange = (f: string, t: string) => {
    if (!isDate(f) || !isDate(t)) return;
    if (t < f) return setErr('The end date must be on or after the start date.');
    setErr(null);
    setParams({ from: f, to: t }, { replace: true });
  };

  if (!property) {
    return (
      <div className="page">
        <PageHeader title="Statement" />
        <div className="card">
          <EmptyState title="Property not found" action={<Link className="btn btn-primary" to="/app/properties">Back to properties</Link>}>
            It may have been deleted.
          </EmptyState>
        </div>
      </div>
    );
  }

  const k = st?.kpis;
  const isDemo = property.source === 'demo';
  return (
    <div className="page statement-page">
      <div className="no-print">
        <PageHeader title="Property statement" subtitle={<Link to="/app/properties">← Properties</Link>}>
          <button type="button" className="btn btn-primary" onClick={() => window.print()}>
            Print / Save as PDF
          </button>
        </PageHeader>
        <div className="filters" role="group" aria-label="Statement period">
          <div className="field-inline">
            <label htmlFor="st-preset">Period</label>
            <select
              id="st-preset"
              className="select"
              value={ps.find((p) => p.from === from && p.to === to)?.key ?? 'custom'}
              onChange={(e) => {
                const p = ps.find((x) => x.key === e.target.value);
                if (p) setRange(p.from, p.to);
              }}
            >
              {ps.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                </option>
              ))}
              <option value="custom" disabled>
                Custom dates
              </option>
            </select>
          </div>
          <div className="field-inline">
            <label htmlFor="st-from">From</label>
            <input id="st-from" type="date" value={from} onChange={(e) => setRange(e.target.value, to)} />
          </div>
          <div className="field-inline">
            <label htmlFor="st-to">To (inclusive)</label>
            <input id="st-to" type="date" value={to} onChange={(e) => setRange(from, e.target.value)} />
          </div>
        </div>
        {err && (
          <p className="form-error" role="alert">
            {err}
          </p>
        )}
      </div>

      {st && k && (
        <article className="card statement" aria-labelledby="st-title">
          <header className="statement-head">
            <div>
              <p className="muted small">{db.settings.workspaceName}</p>
              <h2 id="st-title" className="statement-title">
                {property.name} {isDemo && <Badge tone="demo">Demo data</Badge>}
              </h2>
              {property.location && <p className="muted">{property.location}</p>}
            </div>
            <div className="statement-meta">
              <p>
                <strong>Statement period</strong>
                <span className="block">
                  {formatDate(from)} to {formatDate(st.lastDay)}
                </span>
              </p>
              <p className="muted small">Generated {formatDate(today)} · amounts in {db.settings.currency}</p>
            </div>
          </header>
          {isDemo && <p className="statement-note">This statement uses demo sample data, not real bookings.</p>}

          <section aria-labelledby="st-sum">
            <h3 id="st-sum">Summary</h3>
            <dl className="statement-summary">
              <div>
                <dt>Gross revenue (booked)</dt>
                <dd>{money(k.grossRevenue)}</dd>
              </div>
              <div>
                <dt>Received in period</dt>
                <dd>{money(k.received)}</dd>
              </div>
              <div>
                <dt>Charges</dt>
                <dd>− {money(k.charges)}</dd>
              </div>
              <div>
                <dt>Estimated tax on received ({db.settings.taxRate}% of {db.settings.taxBasis === 'gross' ? 'gross' : 'profit'})</dt>
                <dd>− {money(k.estimatedTaxOnReceived)}</dd>
              </div>
              <div className="statement-total">
                <dt>Net result (received)</dt>
                <dd className={k.profitFromReceived < 0 ? 'neg' : undefined}>{money(k.profitFromReceived)}</dd>
              </div>
              <div>
                <dt>Net result (booked)</dt>
                <dd className={k.netProfit < 0 ? 'neg' : undefined}>
                  {money(k.netProfit)} <span className="muted small">(tax on booked {money(k.estimatedTax)})</span>
                </dd>
              </div>
              <div>
                <dt>Occupancy</dt>
                <dd>
                  {formatPct(k.occupancy)} <span className="muted small">({formatNumber(k.bookedNights)} of {formatNumber(k.availableNights)} nights)</span>
                </dd>
              </div>
              <div>
                <dt>Average daily rate</dt>
                <dd>{money(k.adr)}</dd>
              </div>
            </dl>
          </section>

          <section aria-labelledby="st-rev">
            <h3 id="st-rev">Revenue by booking</h3>
            {st.lines.length === 0 ? (
              <p className="muted">No confirmed stays in this period.</p>
            ) : (
              <div className="table-wrap">
                <table className="table table-compact">
                  <caption className="sr-only">Revenue by booking</caption>
                  <thead>
                    <tr>
                      <th scope="col">Guest</th>
                      <th scope="col">Stay</th>
                      <th scope="col">Channel</th>
                      <th scope="col">Payment status</th>
                      <th scope="col" className="num">Nights in period</th>
                      <th scope="col" className="num">Revenue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {st.lines.map(({ booking: b, nights, revenue, partial }) => (
                      <tr key={b.id}>
                        <th scope="row">{b.guestName || 'Guest'}</th>
                        <td>
                          {formatDate(b.checkIn, { year: false })} to {formatDate(b.checkOut, { year: false })}
                          {partial && <span className="muted small"> (part)</span>}
                        </td>
                        <td>{CHANNEL_LABEL[b.channel]}</td>
                        <td>
                          {paymentStatusLabel(b, today)}
                          {balanceDue(b, today) > 0 && <span className="muted small"> · balance {money(balanceDue(b, today))}</span>}
                        </td>
                        <td className="num">{nights}</td>
                        <td className="num">{money(revenue)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th scope="row" colSpan={5}>
                        Total
                      </th>
                      <td className="num strong">{money(k.grossRevenue)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>

          <section aria-labelledby="st-chg">
            <h3 id="st-chg">Charges by category</h3>
            {st.categories.length === 0 ? (
              <p className="muted">No charges assigned to this property in this period.</p>
            ) : (
              <div className="table-wrap">
                <table className="table table-compact">
                  <caption className="sr-only">Charges by category</caption>
                  <thead>
                    <tr>
                      <th scope="col">Category</th>
                      <th scope="col" className="num">Share</th>
                      <th scope="col" className="num">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {st.categories.map((c) => (
                      <tr key={c.category}>
                        <th scope="row">{c.category}</th>
                        <td className="num">{formatPct(c.share, 0)}</td>
                        <td className="num">{money(c.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th scope="row" colSpan={2}>
                        Total
                      </th>
                      <td className="num strong">{money(k.charges)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>

          <footer className="statement-foot muted small">
            <p>
              Booked revenue is each stay's total spread evenly across its nights; stays crossing the period edge are split. Received is the payments
              dated in the period (expected platform payouts not included), minus refunds. Charges are those assigned to
              this property (portfolio-wide charges are not included). Estimated tax uses the rate set in the app and is not tax advice.
              {st.taxPaid > 0 && ` Tax payments recorded in this period: ${money(st.taxPaid)} (not deducted above).`}
            </p>
          </footer>
        </article>
      )}
    </div>
  );
}
