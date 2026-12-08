import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatDate, monthLabel, parts } from '../lib/dates';
import type { Interval } from '../lib/period';
import type { SeriesPoint } from '../lib/metrics';

export function bucketLabel(p: { start: string }, interval: Interval): string {
  if (interval === 'day') return formatDate(p.start, { year: false });
  if (interval === 'month') return monthLabel(p.start);
  return String(parts(p.start).y);
}

const axis = { stroke: 'var(--grid)', tick: { fill: 'var(--text-muted)', fontSize: 12 }, tickLine: false };
const grid = <CartesianGrid stroke="var(--grid)" vertical={false} />;
const tooltipStyle = {
  contentStyle: { background: 'var(--surface)', border: '1px solid var(--border-strong)', borderRadius: 8, color: 'var(--text)', fontSize: 13 },
  labelStyle: { color: 'var(--text)', fontWeight: 600 },
  itemStyle: { color: 'var(--text)' },
  cursor: { fill: 'var(--hover)', stroke: 'var(--border-strong)' },
};

type Fmt = (v: number) => string;

/** Legend labels use the text colour; the swatch next to them carries the series identity. */
const legendText = (value: string) => <span style={{ color: 'var(--text)' }}>{value}</span>;

function rows(series: SeriesPoint[], interval: Interval) {
  return series.map((p) => ({ ...p, label: bucketLabel(p, interval) }));
}

export function RevenueChart({ series, interval, money, compact }: { series: SeriesPoint[]; interval: Interval; money: Fmt; compact: Fmt }) {
  return (
    <div className="chart" aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows(series, interval)} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap={series.length > 60 ? 0 : '20%'}>
          {grid}
          <XAxis dataKey="label" {...axis} minTickGap={16} />
          <YAxis {...axis} width={72} tickFormatter={compact} axisLine={false} />
          <Tooltip {...tooltipStyle} formatter={(v: number) => [money(v), 'Revenue']} />
          <Bar dataKey="revenue" name="Revenue" fill="var(--series-1)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function OccupancyChart({ series, interval }: { series: SeriesPoint[]; interval: Interval }) {
  const data = rows(series, interval).map((r) => ({ ...r, occPct: r.occupancy === null ? null : r.occupancy * 100 }));
  return (
    <div className="chart" aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          {grid}
          <XAxis dataKey="label" {...axis} minTickGap={16} />
          <YAxis {...axis} width={44} domain={[0, 100]} tickFormatter={(v: number) => `${v}%`} axisLine={false} />
          <Tooltip {...tooltipStyle} formatter={(v: number) => [`${v.toFixed(1)}%`, 'Occupancy']} />
          <Line
            dataKey="occPct"
            name="Occupancy"
            stroke="var(--series-1)"
            strokeWidth={2}
            dot={series.length <= 24 ? { r: 3 } : false}
            connectNulls={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function RevenueChargesNetChart({ series, interval, money, compact }: { series: SeriesPoint[]; interval: Interval; money: Fmt; compact: Fmt }) {
  return (
    <div className="chart" aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows(series, interval)} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2}>
          {grid}
          <XAxis dataKey="label" {...axis} minTickGap={16} />
          <YAxis {...axis} width={72} tickFormatter={compact} axisLine={false} />
          <Tooltip {...tooltipStyle} formatter={(v: number, name: string) => [money(v), name]} />
          <Legend wrapperStyle={{ fontSize: 13 }} formatter={legendText} />
          <Bar dataKey="revenue" name="Revenue" fill="var(--series-1)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
          <Bar dataKey="charges" name="Charges" fill="var(--series-2)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
          <Line dataKey="net" name="Net (before tax)" stroke="var(--series-3)" strokeWidth={2} dot={false} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

export function AdrRevparChart({ series, interval, money, compact }: { series: SeriesPoint[]; interval: Interval; money: Fmt; compact: Fmt }) {
  return (
    <div className="chart" aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows(series, interval)} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          {grid}
          <XAxis dataKey="label" {...axis} minTickGap={16} />
          <YAxis {...axis} width={72} tickFormatter={compact} axisLine={false} />
          <Tooltip {...tooltipStyle} formatter={(v: number, name: string) => [money(v), name]} />
          <Legend wrapperStyle={{ fontSize: 13 }} formatter={legendText} />
          <Line dataKey="adr" name="Daily rate (ADR)" stroke="var(--series-1)" strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
          <Line dataKey="revpar" name="RevPAR" stroke="var(--series-2)" strokeWidth={2} strokeDasharray="6 3" dot={false} connectNulls={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
