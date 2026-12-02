/**
 * Exact money for invoices: amounts are integer minor units (e.g. cents), never floats.
 * The number of minor digits comes from the currency (KES/USD 2, UGX 0, ...).
 */
export function minorDigits(currency: string): number {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/** Parses user input like "1,234.5" into minor units. Returns null if invalid or too precise. */
export function parseMoney(input: string, currency: string): number | null {
  const s = input.trim().replace(/[,\s]/g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const digits = minorDigits(currency);
  const [whole, frac = ''] = s.split('.');
  if (frac.length > digits) return null;
  const minor = Number(whole) * 10 ** digits + Number(frac.padEnd(digits, '0') || '0');
  return Number.isSafeInteger(minor) ? minor : null;
}

/** Minor units -> plain decimal string for inputs ("1234.50"). */
export function minorToInput(minor: number, currency: string): string {
  const d = minorDigits(currency);
  return d === 0 ? String(minor) : (minor / 10 ** d).toFixed(d);
}

/** Formats minor units with the currency's own decimals, e.g. "KES 1,234.50". */
export function formatMinor(minor: number, currency: string): string {
  const sign = minor < 0 ? '-' : '';
  return `${sign}${currency} ${formatMinorPlain(Math.abs(minor), currency)}`;
}

/** Minor units as a number without the currency code, e.g. "1,234.50" (for columns headed with the currency). */
export function formatMinorPlain(minor: number, currency: string): string {
  const d = minorDigits(currency);
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 10 ** d).toLocaleString('en');
  const frac = d ? `.${String(abs % 10 ** d).padStart(d, '0')}` : '';
  return `${sign}${whole}${frac}`;
}

/** Line total in minor units: quantity (up to 2 decimals) x unit price, rounded half away from zero. */
export function lineTotal(quantity: number, unitPriceMinor: number): number {
  const q100 = Math.round(quantity * 100);
  const raw = (q100 * unitPriceMinor) / 100;
  return Math.sign(raw) * Math.round(Math.abs(raw));
}
