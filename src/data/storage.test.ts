import { describe, expect, it } from 'vitest';
import { migrate } from './storage';

describe('migrate', () => {
  it('loads data saved before payment fields, sync settings and sync keys existed', () => {
    const old = {
      version: 1,
      properties: [{ id: 'p1', name: 'A', location: '', listedSince: null, source: 'manual' }],
      bookings: [{ id: 'b1', propertyId: 'p1', guestName: 'G', checkIn: '2026-01-01', checkOut: '2026-01-02', amount: 1, channel: 'airbnb', status: 'confirmed', payoutReceived: false, cleanerId: null, notes: '', source: 'manual' }],
      settings: { currency: 'USD', theme: 'dark', taxRate: 5, taxBasis: 'gross', workspaceName: 'W', userName: '', userEmail: '' },
    };
    const db = migrate(old);
    expect(db.bookings[0].paymentRef).toBeUndefined();
    expect(db.settings.currency).toBe('USD');
    expect(db.settings.syncPassphrase).toBe('');
    expect(db.settings.lastSync).toBeNull();
    expect(db.charges).toEqual([]);
    expect(db.synced).toEqual([]);
  });
  it('returns an empty workspace for missing or invalid data', () => {
    expect(migrate(null).properties).toEqual([]);
    expect(migrate('garbage').settings.taxRate).toBe(0);
  });
});
