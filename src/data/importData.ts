import type { Db } from '../lib/types';
import { migrate } from './migrate';

export interface ParsedImport {
  /** The workspace to save, with the sync passphrase removed. */
  db: Db;
  /** The passphrase from the file, if any. It stays on this device. */
  passphrase: string;
  counts: { properties: number; bookings: number; invoices: number };
}

/** Reads a Settings → Export JSON file (hostledger-export.json) and runs it through migrate. */
export function parseImport(text: string): ParsedImport {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('That file is not valid JSON. Choose the hostledger-export.json file from Settings → Export JSON.');
  }
  const r = raw as Record<string, unknown> | null;
  const looksRight = !!r && typeof r === 'object' && !Array.isArray(r) && ['properties', 'bookings', 'settings'].some((k) => k in r);
  if (!looksRight) throw new Error('That file does not look like a HostLedger export. Choose the hostledger-export.json file from Settings → Export JSON.');
  const db = migrate(raw);
  const passphrase = typeof db.settings.syncPassphrase === 'string' ? db.settings.syncPassphrase : '';
  return {
    db: { ...db, settings: { ...db.settings, syncPassphrase: '' } },
    passphrase,
    counts: { properties: db.properties.length, bookings: db.bookings.length, invoices: db.invoices.length },
  };
}
