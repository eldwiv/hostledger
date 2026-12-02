import type { ReactNode } from 'react';
import type { Comparison } from '../lib/metrics';
import { formatPct } from '../lib/format';
import { InfoTip } from './InfoTip';

export function Panel({
  title,
  info,
  actions,
  children,
  className = '',
  headingLevel = 2,
}: {
  title: string;
  info?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  headingLevel?: 2 | 3;
}) {
  const H = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <section className={`card panel ${className}`} aria-label={title}>
      <div className="panel-head">
        <div className="panel-title">
          <H>{title}</H>
          {info && <InfoTip label={title}>{info}</InfoTip>}
        </div>
        {actions && <div className="panel-actions">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

type DeltaKind = 'money' | 'points' | 'count';

/**
 * Change vs the previous period as a small pill: "▲ 852% vs prev.". The visible text is shortened;
 * screen readers get the full wording ("Up 852% vs previous period").
 */
export function DeltaPill({
  comparison,
  kind = 'money',
  comparisonLabel = 'vs previous period',
  invert = false,
  showLabel = true,
}: {
  comparison: Comparison | null;
  kind?: DeltaKind;
  comparisonLabel?: string;
  invert?: boolean;
  /** false: arrow and amount only (the full wording stays available to screen readers). */
  showLabel?: boolean;
}) {
  if (!comparison) return <span className="muted delta-none">No previous data</span>;
  const d = comparison.delta;
  const up = d > 0;
  const flat = Math.abs(d) < 1e-9;
  const good = flat ? null : invert ? !up : up;
  const abs = Math.abs(d);
  const amount =
    kind === 'points'
      ? `${(abs * 100).toFixed(1)} pts`
      : comparison.pct === null
        ? kind === 'count'
          ? `${Math.round(abs)}`
          : 'New'
        : formatPct(Math.abs(comparison.pct));
  const short = comparisonLabel === 'vs previous period' ? 'vs prev.' : comparisonLabel;
  const spoken = flat ? `No change ${comparisonLabel}` : amount === 'New' ? `New ${comparisonLabel}` : `${up ? 'Up' : 'Down'} ${amount} ${comparisonLabel}`;
  return (
    <span className={`delta-pill ${good === null ? 'delta-flat' : good ? 'delta-good' : 'delta-bad'}`}>
      <span aria-hidden="true">
        {flat ? '→ No change' : `${up ? '▲' : '▼'} ${amount}`}
        {showLabel ? ` ${short}` : ''}
      </span>
      <span className="sr-only">{spoken}</span>
    </span>
  );
}

export function KpiCard({
  label,
  info,
  value,
  comparison,
  kind = 'money',
  comparisonLabel = 'vs previous period',
  invert = false,
  sub,
}: {
  label: string;
  info: ReactNode;
  value: string;
  comparison: Comparison | null;
  /** 'points' shows the delta of a ratio in percentage points. */
  kind?: DeltaKind;
  comparisonLabel?: string;
  invert?: boolean;
  sub?: string;
}) {
  return (
    <div className="card kpi">
      <div className="kpi-label">
        <h3>{label}</h3>
        <InfoTip label={label}>{info}</InfoTip>
      </div>
      <p className="kpi-value">{value}</p>
      {sub && <p className="kpi-sub muted">{sub}</p>}
      <p className="kpi-cmp">
        <DeltaPill comparison={comparison} kind={kind} comparisonLabel={comparisonLabel} invert={invert} />
      </p>
    </div>
  );
}

/** Several small KPIs in one full-width card, split into equal cells: label on the left, value and change on the right. */
export function StatStrip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ul className="card stat-strip" aria-label={label}>
      {children}
    </ul>
  );
}

export function StatCell({
  label,
  info,
  value,
  comparison,
  kind = 'money',
  comparisonLabel = 'vs previous period',
  invert = false,
}: {
  label: string;
  info: ReactNode;
  value: string;
  comparison: Comparison | null;
  kind?: DeltaKind;
  comparisonLabel?: string;
  invert?: boolean;
}) {
  return (
    <li className="stat-cell">
      <div className="kpi-label">
        <h3>{label}</h3>
        <InfoTip label={label}>{info}</InfoTip>
      </div>
      <p className="stat-value">
        <span className="stat-num">{value}</span>
        <DeltaPill comparison={comparison} kind={kind} comparisonLabel={comparisonLabel} invert={invert} showLabel={false} />
      </p>
    </li>
  );
}

/** Text alternative for a chart: an expandable data table. */
export function DataTableToggle({ caption, columns, rows }: { caption: string; columns: string[]; rows: (string | number)[][] }) {
  return (
    <details className="chart-table">
      <summary>Show data as table</summary>
      <div className="table-wrap">
        <table className="table table-compact">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {columns.map((c, i) => (
                <th key={c} scope="col" className={i > 0 ? 'num' : undefined}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((v, j) =>
                  j === 0 ? (
                    <th key={j} scope="row">
                      {v}
                    </th>
                  ) : (
                    <td key={j} className="num">
                      {v}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      {children && <div className="page-header-actions">{children}</div>}
    </div>
  );
}
