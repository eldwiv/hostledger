export const CURRENCIES = ['KES', 'USD', 'EUR', 'GBP', 'UGX', 'TZS', 'ZAR', 'AED', 'CAD', 'AUD'] as const;

const cache = new Map<string, Intl.NumberFormat>();
function nf(key: string, make: () => Intl.NumberFormat) {
  let f = cache.get(key);
  if (!f) {
    f = make();
    cache.set(key, f);
  }
  return f;
}

/** Formats money; returns "-" for null or non-finite values. */
export function formatMoney(v: number | null | undefined, currency: string, opts: { compact?: boolean } = {}): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '-';
  const key = `${currency}:${opts.compact ? 'c' : 'f'}`;
  try {
    return nf(key, () =>
      new Intl.NumberFormat('en', {
        style: 'currency',
        currency,
        currencyDisplay: 'code',
        maximumFractionDigits: opts.compact ? 1 : 0,
        notation: opts.compact ? 'compact' : 'standard',
      }),
    )
      .format(v)
      .replace(/\u00a0/g, ' ');
  } catch {
    return `${currency} ${Math.round(v).toLocaleString('en')}`;
  }
}

export function formatPct(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '-';
  return `${(v * 100).toFixed(digits)}%`;
}

export function formatNumber(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '-';
  return Math.round(v).toLocaleString('en');
}

export function newId(prefix: string): string {
  const rnd = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}${rnd}`;
}
