import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { AdrRevparChart, bucketLabel, OccupancyChart, RevenueChargesNetChart, RevenueChart } from '../components/charts';
import { DataTableToggle, KpiCard, PageHeader, Panel, StatCell, StatStrip } from '../components/Panels';
import { Segmented } from '../components/Segmented';
import { DemoBadge, EmptyState } from '../components/States';
import { oneOf, useLocalState } from '../components/useLocalState';
import { useData, useReadyDb } from '../data/DataContext';
import { addDays, formatDate } from '../lib/dates';
import { InfoTip } from '../components/InfoTip';
import { formatMoney, formatNumber, formatPct } from '../lib/format';
import {
  cashPosition,
  chargesByCategory,
  compare,
  kpisWithPrevious,
  propertyComparison,
  recentCheckIns,
  timeSeries,
  upcomingCheckIns,
  type CompareMetric,
} from '../lib/metrics';
import { CHANNEL_LABEL } from '../lib/labels';
import { guestInitial } from '../lib/bookings';
import { PERIODS, periodLabel, resolvePeriod, type Interval, type PeriodKey } from '../lib/period';

const PERIOD_KEYS = PERIODS.map((p) => p.key);
const INTERVALS: Interval[] = ['day', 'month', 'year'];
const METRICS: CompareMetric[] = ['revenue', 'netProfit', 'occupancy'];

export function Dashboard() {
  const db = useReadyDb();
  const { today, money, loadDemo } = useData();
  const currency = db.settings.currency;
  const compact = (v: number) => formatMoney(v, currency, { compact: true });

  const [period, setPeriod] = useLocalState<PeriodKey>('period', 'last12m', oneOf(PERIOD_KEYS));
  const [interval, setInterval] = useLocalState<Interval>('interval', 'month', oneOf(INTERVALS));
  const [metric, setMetric] = useLocalState<CompareMetric>('compare', 'revenue', oneOf(METRICS));

  const range = useMemo(() => resolvePeriod(period, today), [period, today]);
  const { current: k, previous: p } = useMemo(() => kpisWithPrevious(db, range, today), [db, range, today]);
  const cash = useMemo(() => cashPosition(db, today), [db, today]);
  const series = useMemo(() => timeSeries(db, range, interval), [db, range, interval]);
  const cats = useMemo(() => chargesByCategory(db.charges, range), [db.charges, range]);
  // Profit on the Dashboard is based on payments received.
  const ranking = useMemo(() => propertyComparison(db, range, metric, { profitFrom: 'received', today }), [db, range, metric, today]);
  const upcoming = useMemo(() => upcomingCheckIns(db.bookings, today), [db.bookings, today]);
  const recent = useMemo(() => recentCheckIns(db.bookings, today), [db.bookings, today]);

  const prevHas = p.hasActivity;
  const noProperties = db.properties.length === 0;
  const hasSeriesData = series.some((s) => s.revenue !== 0 || s.charges !== 0);
  const hasOccData = series.some((s) => s.occupancy !== null) && k.bookedNights > 0;
  const propName = (id: string) => db.properties.find((x) => x.id === id)?.name ?? 'Unknown property';
  const cleanerName = (id: string | null) => (id ? (db.cleaners.find((c) => c.id === id)?.name ?? 'Unknown') : null);
  const tooDense = interval === 'day' && series.length > 400;

  const addProperty = (
    <Link to="/app/properties?new=1" className="btn btn-primary">
      Add a property
    </Link>
  );

  return (
    <div className="page">
      <PageHeader title="Dashboard" subtitle="Revenue, costs, profit and occupancy across your portfolio.">
        <label className="sr-only" htmlFor="period-select">
          Period
        </label>
        <select id="period-select" className="select" value={period} onChange={(e) => setPeriod(e.target.value as PeriodKey)}>
          {PERIODS.map((x) => (
            <option key={x.key} value={x.key}>
              {x.label}
            </option>
          ))}
        </select>
        <Segmented
          label="Chart interval"
          value={interval}
          onChange={setInterval}
          options={[
            { value: 'day', label: 'Day' },
            { value: 'month', label: 'Month' },
            { value: 'year', label: 'Year' },
          ]}
        />
      </PageHeader>
      <p className="range-note muted">
        {periodLabel(period)}: {formatDate(range.start)} to {formatDate(addDays(range.end, -1))}
      </p>

      {noProperties && (
        <div className="card">
          <EmptyState
            title="No properties yet"
            action={
              <div className="row-gap">
                {addProperty}
                <button type="button" className="btn" onClick={loadDemo}>
                  Load demo data
                </button>
              </div>
            }
          >
            Add your first property to start tracking bookings, charges and profit.
          </EmptyState>
        </div>
      )}

      <section className="kpi-section" aria-labelledby="kpi-h">
        <h2 id="kpi-h" className="sr-only">
          Key metrics
        </h2>
        <div className="kpi-grid kpi-grid-primary">
          <KpiCard
            label="Gross revenue"
            info="Totals for stays in the period (booked), before charges and tax. Stays that cross the period edge are split by night."
            value={money(k.grossRevenue)}
            comparison={compare(k.grossRevenue, p.grossRevenue, prevHas)}
          />
          <KpiCard
            label="Received"
            info="Payments received in the period (deposits, balances and platform payouts, by payment date), minus refunds."
            value={money(k.received)}
            comparison={compare(k.received, p.received, prevHas)}
          />
          <KpiCard
            label="Net profit"
            info="Received minus all charges and estimated tax on what was received. Tax is an estimate from your rate in Settings, not tax advice."
            value={money(k.profitFromReceived)}
            comparison={compare(k.profitFromReceived, p.profitFromReceived, prevHas)}
            sub={`Charges ${money(k.charges)} · Est. tax ${money(k.estimatedTaxOnReceived)}`}
          />
          <KpiCard
            label="Occupancy"
            info="Booked nights divided by available nights."
            value={formatPct(k.occupancy)}
            comparison={compare(k.occupancy, p.occupancy, prevHas)}
            kind="points"
            sub={`${formatNumber(k.bookedNights)} of ${formatNumber(k.availableNights)} nights`}
          />
        </div>
        <StatStrip label="More metrics">
          <StatCell label="Average daily rate" info="ADR: gross revenue divided by booked nights." value={money(k.adr)} comparison={compare(k.adr, p.adr, prevHas)} />
          <StatCell
            label="RevPAR"
            info="Revenue per available night: gross revenue divided by available nights."
            value={money(k.revpar)}
            comparison={compare(k.revpar, p.revpar, prevHas)}
          />
          <StatCell
            label="Upcoming check-ins"
            info="Confirmed arrivals in the next 30 days. Compared with arrivals in the previous 30 days. Not affected by the period selector."
            value={formatNumber(upcoming.length)}
            comparison={compare(upcoming.length, recent.length, upcoming.length + recent.length > 0)}
            kind="count"
            comparisonLabel="vs last 30 days"
          />
        </StatStrip>
      </section>

      <section className="card cash" aria-labelledby="cash-h">
        <div className="panel-head">
          <div className="panel-title">
            <h2 id="cash-h">Cash position</h2>
          </div>
          <p className="muted small">As of today · not affected by the period selector</p>
        </div>
        <dl className="cash-grid">
          <CashItem
            label="Cash on hand"
            value={money(cash.cashOnHand)}
            info={`Payments received to date (${money(cash.received)}), minus refunds and charges marked paid.`}
          />
          <CashItem label="Expected" value={money(cash.expected)} info="Still to come on confirmed bookings: balances guests owe, plus platform payouts not yet marked received." />
          <CashItem
            label="Payables"
            value={money(cash.payables)}
            info={`Unpaid charges (${money(cash.unpaidCharges)}) plus estimated tax due this year (${money(cash.estimatedTaxDue)}).`}
          />
          <CashItem
            label="Overdue"
            value={money(cash.overdue)}
            tone={cash.overdue > 0 ? 'bad' : undefined}
            info={`Unpaid charges past their due date (${cash.overdueCount}).`}
          />
          <CashItem label="Projected net position" value={money(cash.projectedNet)} info="Cash on hand + expected − payables." strong />
        </dl>
      </section>

      <div className="chart-grid">
        <Panel title="Revenue" info="Gross booking revenue per chart interval in the selected period.">
          {!hasSeriesData ? (
            <EmptyState title="No revenue in this period">Add bookings or pick a longer period.</EmptyState>
          ) : tooDense ? (
            <EmptyState title="Too many days to chart">Switch to Month or Year for this period.</EmptyState>
          ) : (
            <>
              <RevenueChart series={series} interval={interval} money={money} compact={compact} />
              <DataTableToggle caption="Revenue per period" columns={['Period', 'Revenue']} rows={series.map((s) => [bucketLabel(s, interval), money(s.revenue)])} />
            </>
          )}
        </Panel>

        <Panel title="Occupancy over time" info="Booked nights ÷ available nights per chart interval.">
          {!hasOccData ? (
            <EmptyState title="No occupancy data">{noProperties ? 'Add a property and its bookings.' : 'No booked nights in this period.'}</EmptyState>
          ) : (
            <>
              <OccupancyChart series={series} interval={interval} />
              <DataTableToggle
                caption="Occupancy over time"
                columns={['Period', 'Booked', 'Available', 'Occupancy']}
                rows={series.map((s) => [bucketLabel(s, interval), s.bookedNights, s.availableNights, formatPct(s.occupancy)])}
              />
            </>
          )}
        </Panel>

        <Panel
          title="Revenue, charges and net"
          info="Operating result before tax: revenue minus charges for each interval. Tax payments are excluded."
          className="span-2"
        >
          {!hasSeriesData ? (
            <EmptyState title="Nothing to compare yet">Add bookings and charges to see your operating result.</EmptyState>
          ) : (
            <>
              <RevenueChargesNetChart series={series} interval={interval} money={money} compact={compact} />
              <DataTableToggle
                caption="Revenue, charges and net"
                columns={['Period', 'Revenue', 'Charges', 'Net']}
                rows={series.map((s) => [bucketLabel(s, interval), money(s.revenue), money(s.charges), money(s.net)])}
              />
            </>
          )}
        </Panel>

        <Panel
          title="Daily rate vs RevPAR"
          info="ADR is revenue per booked night; RevPAR is revenue per available night. The gap between the lines reflects occupancy: at 100% occupancy they meet."
        >
          {k.bookedNights === 0 ? (
            <EmptyState title="No booked nights">Rates appear once a period has bookings.</EmptyState>
          ) : (
            <>
              <AdrRevparChart series={series} interval={interval} money={money} compact={compact} />
              <DataTableToggle
                caption="Daily rate and RevPAR"
                columns={['Period', 'ADR', 'RevPAR']}
                rows={series.map((s) => [bucketLabel(s, interval), money(s.adr), money(s.revpar)])}
              />
            </>
          )}
        </Panel>

        <Panel title="Charges by category" info="Operating charges incurred in the selected period, grouped by category. Tax payments are shown on the Taxes page.">
          {cats.categories.length === 0 ? (
            <EmptyState title="No charges in this period" action={<Link to="/app/charges?new=1" className="btn btn-sm">Add a charge</Link>}>
              Record cleaning, utilities and other costs.
            </EmptyState>
          ) : (
            <>
              <p className="panel-total">
                <span className="muted">Period total</span> <strong>{money(cats.total)}</strong>
              </p>
              <ul className="bar-list">
                {cats.categories.map((c) => (
                  <li key={c.category}>
                    <div className="bar-list-row">
                      <span>{c.category}</span>
                      <span className="num">
                        {money(c.amount)} <span className="muted">· {formatPct(c.share, 0)}</span>
                      </span>
                    </div>
                    <div className="meter" aria-hidden="true">
                      <span style={{ width: `${(c.share ?? 0) * 100}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Panel>

        <Panel
          title="Property comparison"
          info="Your properties ranked by the selected metric for the selected period. Net profit is payments received minus charges assigned to each property and estimated tax; portfolio-wide charges are left out."
          actions={
            <>
              <label className="sr-only" htmlFor="compare-select">
                Compare by
              </label>
              <select id="compare-select" className="select select-sm" value={metric} onChange={(e) => setMetric(e.target.value as CompareMetric)}>
                <option value="revenue">Revenue</option>
                <option value="netProfit">Net profit</option>
                <option value="occupancy">Occupancy</option>
              </select>
            </>
          }
        >
          {ranking.length === 0 ? (
            <EmptyState title="No properties to compare" action={addProperty}>
              Comparison appears once you have properties.
            </EmptyState>
          ) : (
            <ol className="bar-list ranked">
              {ranking.map((r) => {
                const v = metric === 'occupancy' ? r.occupancy : r[metric];
                const max = Math.max(...ranking.map((x) => Math.abs((metric === 'occupancy' ? x.occupancy : x[metric]) ?? 0)), 1e-9);
                const share = v === null ? 0 : Math.abs(v) / (metric === 'occupancy' ? 1 : max);
                return (
                  <li key={r.id}>
                    <div className="bar-list-row">
                      <span>{r.name}</span>
                      <span className={`num${v !== null && v < 0 ? ' neg' : ''}`}>{metric === 'occupancy' ? formatPct(v) : money(v)}</span>
                    </div>
                    <div className={`meter${v !== null && v < 0 ? ' meter-neg' : ''}`} aria-hidden="true">
                      <span style={{ width: `${Math.min(1, share) * 100}%` }} />
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </Panel>

        <Panel
          title="Upcoming check-ins"
          info="Confirmed arrivals in the next 30 days and the cleaner assigned to each."
          actions={
            <Link to="/app/bookings" className="link">
              All bookings
            </Link>
          }
        >
          {upcoming.length === 0 ? (
            <EmptyState title="No arrivals in the next 30 days" action={<Link to="/app/bookings?new=1" className="btn btn-sm">Add a booking</Link>}>
              Upcoming guests will show here.
            </EmptyState>
          ) : (
            <ul className="checkins">
              {upcoming.slice(0, 8).map((b) => (
                <li key={b.id}>
                  <div>
                    <p className="strong">
                      {b.guestName || 'Guest'} <DemoBadge show={b.source === 'demo'} />
                    </p>
                    <p className="muted small">
                      {propName(b.propertyId)} · {CHANNEL_LABEL[b.channel]}
                    </p>
                  </div>
                  <div className="checkin-right">
                    <GuestIcon name={b.guestName} />
                    <p>
                      <time dateTime={b.checkIn}>{formatDate(b.checkIn, { year: false })}</time>
                    </p>
                    <p className="muted small">{cleanerName(b.cleanerId) ?? 'No cleaner assigned'}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}

function CashItem({ label, value, info, tone, strong }: { label: string; value: string; info: string; tone?: 'bad'; strong?: boolean }) {
  return (
    <div className={`cash-item${strong ? ' cash-strong' : tone === 'bad' ? ' cash-bad' : ''}`}>
      <dt>
        {label}
        <InfoTip label={label}>{info}</InfoTip>
      </dt>
      <dd className={tone === 'bad' ? 'neg' : undefined}>{value}</dd>
    </div>
  );
}

/** Guest initial in the app's avatar style; a neutral person icon when the booking has no guest name. */
function GuestIcon({ name }: { name: string }) {
  const initial = guestInitial(name);
  return (
    <span className={`avatar checkin-avatar${initial ? '' : ' avatar-unknown'}`} aria-hidden="true">
      {initial ?? (
        <svg viewBox="0 0 16 16" width="16" height="16">
          <circle cx="8" cy="5.5" r="3" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M2.5 14c.6-2.8 2.8-4.3 5.5-4.3s4.9 1.5 5.5 4.3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      )}
    </span>
  );
}
