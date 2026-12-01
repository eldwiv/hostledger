import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader, Panel } from '../components/Panels';
import { EmptyState } from '../components/States';
import { oneOf, useLocalState } from '../components/useLocalState';
import { useData, useReadyDb } from '../data/DataContext';
import { monthLabel } from '../lib/dates';
import { formatPct } from '../lib/format';
import { CHANNEL_LABEL } from '../lib/labels';
import { bookingNights, chargesByCategory, computeKpis, propertyComparison, revenueInRange, safeDivide, timeSeries } from '../lib/metrics';
import { PERIODS, resolvePeriod, type PeriodKey } from '../lib/period';
import type { Channel } from '../lib/types';

/**
 * Assumption: the reference's Insights page was not inspected. This page derives plain-language
 * observations from the same metrics as the dashboard; nothing here is predicted or AI-generated.
 */
export function Insights() {
  const db = useReadyDb();
  const { today, money } = useData();
  const [period, setPeriod] = useLocalState<PeriodKey>('insights-period', 'last12m', oneOf(PERIODS.map((p) => p.key)));
  const range = useMemo(() => resolvePeriod(period, today), [period, today]);

  const data = useMemo(() => {
    const k = computeKpis(db, range);
    const months = timeSeries(db, range, 'month').filter((m) => m.availableNights > 0);
    const busiest = [...months].filter((m) => m.occupancy !== null).sort((a, b) => (b.occupancy ?? 0) - (a.occupancy ?? 0))[0];
    const quietest = [...months].filter((m) => m.occupancy !== null).sort((a, b) => (a.occupancy ?? 0) - (b.occupancy ?? 0))[0];
    const bestRate = [...months].filter((m) => m.adr !== null).sort((a, b) => (b.adr ?? 0) - (a.adr ?? 0))[0];
    const byNet = propertyComparison(db, range, 'netProfit');
    const cats = chargesByCategory(db.charges, range);
    const inRange = db.bookings.filter((b) => b.checkIn >= range.start && b.checkIn < range.end);
    const confirmed = inRange.filter((b) => b.status === 'confirmed');
    const channels = new Map<Channel, number>();
    for (const b of db.bookings.filter((x) => x.status === 'confirmed')) channels.set(b.channel, (channels.get(b.channel) ?? 0) + revenueInRange(b, range));
    const channelRows = [...channels.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    return {
      k,
      busiest,
      quietest,
      bestRate,
      byNet,
      cats,
      stays: confirmed.length,
      avgStay: safeDivide(confirmed.reduce((s, b) => s + bookingNights(b), 0), confirmed.length),
      cancelRate: safeDivide(inRange.length - confirmed.length, inRange.length),
      channelRows,
      margin: safeDivide(k.netProfit, k.grossRevenue),
    };
  }, [db, range]);

  const empty = !data.k.hasActivity;

  return (
    <div className="page">
      <PageHeader title="Insights" subtitle="Plain-language observations calculated from your bookings and charges.">
        <label className="sr-only" htmlFor="ins-period">
          Period
        </label>
        <select id="ins-period" className="select" value={period} onChange={(e) => setPeriod(e.target.value as PeriodKey)}>
          {PERIODS.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
        </select>
      </PageHeader>
      {empty ? (
        <div className="card">
          <EmptyState title="Not enough data for insights" action={<Link className="btn btn-primary" to="/app/bookings?new=1">Add a booking</Link>}>
            Insights appear once this period has bookings or charges.
          </EmptyState>
        </div>
      ) : (
        <div className="chart-grid">
          <Panel title="Highlights" className="span-2">
            <ul className="insights">
              <li>
                Profit margin after charges and estimated tax: <strong>{formatPct(data.margin)}</strong> ({money(data.k.netProfit)} on{' '}
                {money(data.k.grossRevenue)}).
              </li>
              {data.busiest && data.quietest && data.busiest !== data.quietest && (
                <li>
                  Busiest month: <strong>{monthLabel(data.busiest.start)}</strong> at {formatPct(data.busiest.occupancy)} occupancy. Quietest:{' '}
                  <strong>{monthLabel(data.quietest.start)}</strong> at {formatPct(data.quietest.occupancy)}.
                </li>
              )}
              {data.bestRate && (
                <li>
                  Highest average daily rate: <strong>{money(data.bestRate.adr)}</strong> in {monthLabel(data.bestRate.start)}.
                </li>
              )}
              {data.byNet.length > 1 && (
                <li>
                  Most profitable property: <strong>{data.byNet[0].name}</strong> ({money(data.byNet[0].netProfit)}). Least:{' '}
                  <strong>{data.byNet[data.byNet.length - 1].name}</strong> ({money(data.byNet[data.byNet.length - 1].netProfit)}).
                </li>
              )}
              {data.cats.categories[0] && (
                <li>
                  Biggest cost: <strong>{data.cats.categories[0].category}</strong>, {formatPct(data.cats.categories[0].share, 0)} of charges (
                  {money(data.cats.categories[0].amount)}).
                </li>
              )}
              {data.avgStay !== null && (
                <li>
                  {data.stays} stay(s) started in this period; average length <strong>{data.avgStay.toFixed(1)} nights</strong>. Cancellation rate{' '}
                  {formatPct(data.cancelRate)}.
                </li>
              )}
            </ul>
          </Panel>
          <Panel title="Revenue by channel" info="Channel is whatever you recorded on each booking. It does not imply the booking was synced.">
            {data.channelRows.length === 0 ? (
              <EmptyState title="No revenue in this period">Add bookings to see your channel mix.</EmptyState>
            ) : (
              <ul className="bar-list">
                {data.channelRows.map(([ch, v]) => {
                  const share = safeDivide(v, data.k.grossRevenue);
                  return (
                    <li key={ch}>
                      <div className="bar-list-row">
                        <span>{CHANNEL_LABEL[ch]}</span>
                        <span className="num">
                          {money(v)} <span className="muted">· {formatPct(share, 0)}</span>
                        </span>
                      </div>
                      <div className="meter" aria-hidden="true">
                        <span style={{ width: `${(share ?? 0) * 100}%` }} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
          <Panel title="Per-property summary">
            <div className="table-wrap">
              <table className="table table-compact">
                <caption className="sr-only">Per-property summary</caption>
                <thead>
                  <tr>
                    <th scope="col">Property</th>
                    <th scope="col" className="num">Revenue</th>
                    <th scope="col" className="num">Occupancy</th>
                    <th scope="col" className="num">Net</th>
                  </tr>
                </thead>
                <tbody>
                  {data.byNet.map((r) => (
                    <tr key={r.id}>
                      <th scope="row">{r.name}</th>
                      <td className="num">{money(r.revenue)}</td>
                      <td className="num">{formatPct(r.occupancy)}</td>
                      <td className={`num${r.netProfit < 0 ? ' neg' : ''}`}>{money(r.netProfit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
