import { describe, expect, it } from 'vitest';
import { emptyDb } from '../lib/types';
import { parseImport } from './importData';

describe('parseImport', () => {
  it('reads an export, runs migrate and pulls the passphrase out', () => {
    const exported = emptyDb();
    exported.settings.syncPassphrase = 'kept on this device only';
    exported.properties.push({ id: 'p1', name: 'Kilimani 2BR', location: '', listedSince: null, source: 'manual' } as never);
    const r = parseImport(JSON.stringify(exported));
    expect(r.passphrase).toBe('kept on this device only');
    expect(r.db.settings.syncPassphrase).toBe('');
    expect(JSON.stringify(r.db)).not.toContain('kept on this device only');
    expect(r.counts).toEqual({ properties: 1, bookings: 0, invoices: 0 });
  });
  it('fills in fields that old exports do not have', () => {
    const r = parseImport(JSON.stringify({ properties: [], settings: { currency: 'USD' } }));
    expect(r.db.settings.currency).toBe('USD');
    expect(r.db.charges).toEqual([]);
  });
  it('rejects files that are not HostLedger exports', () => {
    expect(() => parseImport('not json')).toThrow('not valid JSON');
    expect(() => parseImport('[1,2]')).toThrow('does not look like a HostLedger export');
    expect(() => parseImport('{"hello":"world"}')).toThrow('does not look like a HostLedger export');
  });
});
