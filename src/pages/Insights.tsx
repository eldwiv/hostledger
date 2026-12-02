import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader, Panel } from '../components/Panels';
import { EmptyState } from '../components/States';
import { oneOf, useLocalState } from '../components/useLocalState';
import { useData, useReadyDb } from '../data/DataContext';
import { monthLabel } from '../lib/dates';
import { formatPct } from '../lib/format';
import { CHANNEL_LABEL } from '../lib/labels';
import { bookingNights, chargesByCategory, completedMonths, computeKpis, propertyComparison, revenueInRange, safeDivide, utilityCostPerNight } from '../lib/metrics';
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
    const k = computeKpis(db, range, { today });
    // The current month is still in progress, so it is left out of month-vs-month comparisons.
    const months = completedMonths(db, range, today);
    const busiest = [...months].filter((m) => m.occupancy !== null).sort((a, b) => (b.occupancy ?? 0) - (a.occupancy ?? 0))[0];
    const quietest = [...months].filter((m) => m.occupancy !== null).sort((a, b) => (a.occupancy ?? 0) - (b.occupancy ?? 0))[0];
    const bestRate = [...months].filter((m) => m.adr !== null).sort((a, b) => (b.adr ?? 0) - (a.adr ?? 0))[0];
    const byNet = propertyComparison(db, range, 'netProfit', { profitFrom: 'received', today });
    const bookedNet = new Map(propertyComparison(db, range, 'netProfit').map((r) => [r.id, r.netProfit]));
    const cats = chargesByCategory(db.charges, range);
    const inRange = db.bookings.filter((b) => b.checkIn >= range.start && b.checkIn < range.end);
    const confirmed = inRange.filter((b) => b.status === 'confirmed');
    const channels = new Map<Channel, number>();
    // "Referral (Agent)" bookings (stored channel 'other') count as direct.
    for (const b of db.bookings.filter((x) => x.status === 'confirmed')) {
      const ch: Channel = b.channel === 'other' ? 'direct' : b.channel;
      channels.set(ch, (channels.get(ch) ?? 0) + revenueInRange(b, range));
    }
    const hasOther = db.bookings.some((x) => x.status === 'confirmed' && x.channel === 'other' && revenueInRange(x, range) > 0);
    const channelRows = [...channels.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    return {
      k,
      busiest,
      quietest,
      bestRate,
      byNet,
      bookedNet,
      hasOther,
      cats,
      stays: confirmed.length,
      avgStay: safeDivide(confirmed.reduce((s, b) => s + bookingNights(b), 0), confirmed.length),
      cancelRate: safeDivide(inRange.length - confirmed.length, inRange.length),
      channelRows,
      margin: safeDivide(k.netProfit, k.grossRevenue),
      marginReceived: safeDivide(k.profitFromReceived, k.received),
      completedMonthCount: months.length,
      utilities: utilityCostPerNight(db, range),
    };
  }, [db, range, today]);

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
                Profit after charges and estimated tax: <strong>{money(data.k.profitFromReceived)}</strong> from {money(data.k.received)} received (
                {formatPct(data.marginReceived)}). Booked: {money(data.k.netProfit)} on {money(data.k.grossRevenue)} ({formatPct(data.margin)}).
              </li>
              {data.busiest && data.quietest && data.busiest !== data.quietest && (
                <li>
                  Busiest month: <strong>{monthLabel(data.busiest.start)}</strong> at {formatPct(data.busiest.occupancy)} occupancy. Quietest:{' '}
                  <strong>{monthLabel(data.quietest.start)}</strong> at {formatPct(data.quietest.occupancy)}.
                </li>
              )}
              {data.completedMonthCount === 0 && <li className="muted">No completed month in this period yet, so month comparisons are skipped.</li>}
              {data.bestRate && (
                <li>
                  Highest average daily rate: <strong>{money(data.bestRate.adr)}</strong> in {monthLabel(data.bestRate.start)}.
                </li>
              )}
              {data.byNet.length > 1 && (
                <li>
                  Most profitable property (received): <strong>{data.byNet[0].name}</strong> ({money(data.byNet[0].netProfit)}). Least:{' '}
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
            <p className="muted small">Month comparisons leave out the current month, which is still in progress.</p>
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
                        <span>{ch === 'direct' && data.hasOther ? 'Direct, incl. Referral (Agent)' : CHANNEL_LABEL[ch]}</span>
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
          <Panel
            title="Utility cost per booked night"
            className="span-2"
            info="Electricity, Water and Utilities charges assigned to each property in this period, divided by its booked nights. Portfolio-wide charges are not included."
          >
            {data.utilities.every((u) => u.total === 0) ? (
              <EmptyState title="No utility charges in this period">Record Electricity, Water or Utilities charges against a property.</EmptyState>
            ) : (
              <div className="table-wrap" tabIndex={0} role="region" aria-label="Utility cost per booked night">
                <table className="table table-compact">
                  <caption className="sr-only">Utility cost per booked night by property</caption>
                  <thead>
                    <tr>
                      <th scope="col">Property</th>
                      <th scope="col" className="num">Electricity</th>
                      <th scope="col" className="num">Water</th>
                      <th scope="col" className="num">Other utilities</th>
                      <th scope="col" className="num">Booked nights</th>
                      <th scope="col" className="num">Per booked night</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.utilities.map((u) => (
                      <tr key={u.id}>
                        <th scope="row">{u.name}</th>
                        <td className="num">{money(u.byCategory.Electricity)}</td>
                        <td className="num">{money(u.byCategory.Water)}</td>
                        <td className="num">{money(u.byCategory.Utilities)}</td>
                        <td className="num">{u.bookedNights}</td>
                        <td className="num strong">{money(u.perNight)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
          <Panel title="Per-property summary">
            <div className="table-wrap" tabIndex={0} role="region" aria-label="Per-property summary">
              <table className="table table-compact">
                <caption className="sr-only">Per-property summary</caption>
                <thead>
                  <tr>
                    <th scope="col">Property</th>
                    <th scope="col" className="num">Revenue</th>
                    <th scope="col" className="num">Occupancy</th>
                    <th scope="col" className="num">Profit (received)</th>
                    <th scope="col" className="num">Profit (booked)</th>
                  </tr>
                </thead>
                <tbody>
                  {data.byNet.map((r) => (
                    <tr key={r.id}>
                      <th scope="row">{r.name}</th>
                      <td className="num">{money(r.revenue)}</td>
                      <td className="num">{formatPct(r.occupancy)}</td>
                      <td className={`num${r.netProfit < 0 ? ' neg' : ''}`}>{money(r.netProfit)}</td>
                      <td className={`num${(data.bookedNet.get(r.id) ?? 0) < 0 ? ' neg' : ''}`}>{money(data.bookedNet.get(r.id) ?? 0)}</td>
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
