import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { DataTableToggle, PageHeader, Panel } from '../components/Panels';
import { EmptyState } from '../components/States';
import { useData, useReadyDb } from '../data/DataContext';
import { iso, monthLabel, parts } from '../lib/dates';
import { cashPosition, computeKpis, grossRevenue, operatingCharges, taxPayments, estimatedTax } from '../lib/metrics';
import { buckets } from '../lib/period';
import { TableWrap } from '../components/TableWrap';

export function Taxes() {
  const db = useReadyDb();
  const { today, money, updateSettings } = useData();
  const thisYear = parts(today).y;
  const years = useMemo(() => {
    const ys = new Set<number>([thisYear]);
    db.bookings.forEach((b) => ys.add(parts(b.checkIn).y));
    db.charges.forEach((c) => ys.add(parts(c.date).y));
    return [...ys].sort((a, b) => b - a);
  }, [db, thisYear]);
  const [year, setYear] = useState(thisYear);
  const range = { start: iso(year, 1, 1), end: iso(year + 1, 1, 1) };
  const months = buckets(range, 'month').map((m) => {
    const revenue = grossRevenue(db.bookings, m);
    const charges = operatingCharges(db.charges, m);
    return { m, revenue, charges, tax: estimatedTax(revenue, charges, db.settings), paid: taxPayments(db.charges, m) };
  });
  const totals = months.reduce((a, r) => ({ revenue: a.revenue + r.revenue, charges: a.charges + r.charges, paid: a.paid + r.paid }), { revenue: 0, charges: 0, paid: 0 });
  const yearTax = estimatedTax(totals.revenue, totals.charges, db.settings);
  const cash = cashPosition(db, today);
  const { taxRate, taxBasis } = db.settings;

  return (
    <div className="page">
      <PageHeader title="Taxes" subtitle="Estimated tax per month and per property, from the rate you set." />
      <div className="banner banner-info" role="note">
        These are estimates from a single flat rate you choose. They are not tax advice; check your obligations with a tax professional.
      </div>

      <Panel title="Estimate settings" info="Rate defaults to 0%. Basis: gross revenue, or profit (revenue minus operating charges, never below 0).">
        <div className="filters">
          <div className="field-inline">
            <label htmlFor="tx-rate">Rate (%)</label>
            <input
              id="tx-rate"
              type="number"
              min="0"
              max="100"
              step="0.1"
              value={taxRate}
              onChange={(e) => {
                const v = Number(e.target.value);
                updateSettings({ taxRate: Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 0 });
              }}
            />
          </div>
          <div className="field-inline">
            <label htmlFor="tx-basis">Applied to</label>
            <select id="tx-basis" className="select" value={taxBasis} onChange={(e) => updateSettings({ taxBasis: e.target.value as 'gross' | 'profit' })}>
              <option value="gross">Gross revenue</option>
              <option value="profit">Profit before tax</option>
            </select>
          </div>
          <div className="field-inline">
            <label htmlFor="tx-year">Year</label>
            <select id="tx-year" className="select" value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {years.map((y) => (
                <option key={y}>{y}</option>
              ))}
            </select>
          </div>
        </div>
        {taxRate === 0 && <p className="muted small">The rate is 0%, so every estimate below is 0. Set your rate to see figures.</p>}
      </Panel>

      <div className="kpi-grid kpi-grid-3">
        <div className="card kpi">
          <h2 className="kpi-label h3">Estimated tax, {year}</h2>
          <p className="kpi-value">{money(yearTax)}</p>
        </div>
        <div className="card kpi">
          <h2 className="kpi-label h3">Tax payments recorded, {year}</h2>
          <p className="kpi-value">{money(totals.paid)}</p>
          <p className="muted small">
            Charges in the “Tax payment” category. <Link to="/app/charges?new=1">Record one</Link>
          </p>
        </div>
        <div className="card kpi">
          <h2 className="kpi-label h3">Estimated tax due, {thisYear} to date</h2>
          <p className="kpi-value">{money(cash.estimatedTaxDue)}</p>
          <p className="muted small">Included in Payables on the dashboard.</p>
        </div>
      </div>

      <div className="chart-grid">
        <Panel title="By month" info="Revenue and operating charges for each month, with the tax estimate for that month on its own.">
          {totals.revenue === 0 && totals.charges === 0 ? (
            <EmptyState title={`No activity in ${year}`}>Bookings and charges in this year will appear here.</EmptyState>
          ) : (
            <TableWrap label={`Estimated tax by month, ${year}, table`}>
              <table className="table table-compact">
                <caption className="sr-only">Estimated tax by month, {year}</caption>
                <thead>
                  <tr>
                    <th scope="col">Month</th>
                    <th scope="col" className="num">Revenue</th>
                    <th scope="col" className="num">Charges</th>
                    <th scope="col" className="num">Est. tax</th>
                    <th scope="col" className="num">Paid</th>
                  </tr>
                </thead>
                <tbody>
                  {months.map((r) => (
                    <tr key={r.m.start}>
                      <th scope="row">{monthLabel(r.m.start)}</th>
                      <td className="num">{money(r.revenue)}</td>
                      <td className="num">{money(r.charges)}</td>
                      <td className="num">{money(r.tax)}</td>
                      <td className="num">{money(r.paid)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {taxBasis === 'profit' && <p className="muted small table-note">With profit basis, loss months are 0, so months may not add up to the yearly figure.</p>}
            </TableWrap>
          )}
        </Panel>
        <Panel title="By property" info="Each property's estimate for the year uses its own revenue and assigned charges. Portfolio-wide charges are not split.">
          {db.properties.length === 0 ? (
            <EmptyState title="No properties" action={<Link className="btn btn-primary" to="/app/properties?new=1">Add a property</Link>}>
              Add a property to see per-property estimates.
            </EmptyState>
          ) : (
            <>
              <ul className="bar-list">
                {db.properties.map((p) => {
                  const k = computeKpis(db, range, { propertyId: p.id });
                  return (
                    <li key={p.id} className="bar-list-row">
                      <span>{p.name}</span>
                      <span className="num">
                        {money(k.estimatedTax)} <span className="muted small">on {money(taxBasis === 'gross' ? k.grossRevenue : k.grossRevenue - k.charges)}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
              <DataTableToggle
                caption="Per-property estimate"
                columns={['Property', 'Revenue', 'Charges', 'Est. tax']}
                rows={db.properties.map((p) => {
                  const k = computeKpis(db, range, { propertyId: p.id });
                  return [p.name, money(k.grossRevenue), money(k.charges), money(k.estimatedTax)];
                })}
              />
            </>
          )}
        </Panel>
      </div>
    </div>
  );
}
