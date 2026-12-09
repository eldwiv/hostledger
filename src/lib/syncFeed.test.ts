import { describe, expect, it } from 'vitest';
import { decryptFeed, encryptFeed, eventsFromIcal, mergeFeed, parseFeedConfig, WrongPassphraseError, type FeedPayload } from './syncFeed';
import { emptyDb, type Db } from './types';

const ICS = [
  'BEGIN:VCALENDAR',
  'BEGIN:VEVENT',
  'DTSTART;VALUE=DATE:20261205',
  'DTEND;VALUE=DATE:20261208',
  'UID:abc123@airbnb.com',
  'SUMMARY:Reserved',
  'DESCRIPTION:Reservation URL: https://example.test/HMABC\\nPhone Number (Last 4 Digits): 1234',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART;VALUE=DATE:20261220',
  'DTEND;VALUE=DATE:20261222',
  'UID:blk@airbnb.com',
  'SUMMARY:Airbnb (Not available)',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART;VALUE=DATE:20260101',
  'DTEND;VALUE=DATE:20260105',
  'UID:old@airbnb.com',
  'SUMMARY:Reserved',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

const PASS = 'correct horse battery staple';

describe('eventsFromIcal', () => {
  it('drops descriptions and old stays, hashes UIDs, flags blocks', async () => {
    const ev = await eventsFromIcal({ key: 'unit-a', url: 'https://x', channel: 'airbnb' }, ICS, '2026-12-01');
    expect(ev).toHaveLength(2);
    expect(ev[0]).toMatchObject({ feedKey: 'unit-a', channel: 'airbnb', summary: 'Reserved', checkIn: '2026-12-05', checkOut: '2026-12-08', maybeBlock: false });
    expect(ev[0].id).toMatch(/^[0-9a-f]{24}$/);
    expect(JSON.stringify(ev)).not.toMatch(/HMABC|1234|abc123/);
    expect(ev[1].maybeBlock).toBe(true);
  });

  it('marks a feed with no channel as unknown, not Referral (Agent)', async () => {
    const ev = await eventsFromIcal({ key: 'unit-a', url: 'https://x' }, ICS, '2026-12-01');
    expect(ev.every((e) => e.channel === 'unknown')).toBe(true);
    const kept = await eventsFromIcal({ key: 'unit-a', url: 'https://x', channel: 'other' }, ICS, '2026-12-01');
    expect(kept.every((e) => e.channel === 'other')).toBe(true);
  });
});

describe('encryption', () => {
  const payload: FeedPayload = { generatedAt: '2026-12-01T00:00:00Z', feeds: [{ key: 'a', channel: 'airbnb', ok: true, eventCount: 0 }], events: [] };
  it('round-trips and hides the content', async () => {
    const enc = await encryptFeed(payload, PASS);
    expect(JSON.stringify(enc)).not.toContain('airbnb');
    expect(await decryptFeed(enc, PASS)).toEqual(payload);
  });
  it('rejects the wrong passphrase', async () => {
    const enc = await encryptFeed(payload, PASS);
    await expect(decryptFeed(enc, 'wrong passphrase entirely')).rejects.toBeInstanceOf(WrongPassphraseError);
  });
});

describe('parseFeedConfig', () => {
  it('validates keys and https URLs', () => {
    expect(parseFeedConfig('[{"key":" Unit-A ","url":"https://a.test/x.ics","channel":"airbnb"}]')).toEqual([{ key: 'unit-a', url: 'https://a.test/x.ics', channel: 'airbnb' }]);
    expect(() => parseFeedConfig('[{"key":"a","url":"http://a.test"}]')).toThrow(/https/);
    expect(() => parseFeedConfig('{}')).toThrow(/array/);
  });
});

describe('mergeFeed', () => {
  const base = (): Db => ({
    ...emptyDb(),
    properties: [
      { id: 'p1', name: 'Unit A', location: '', listedSince: null, syncKey: 'Unit-A', source: 'manual' },
      { id: 'p2', name: 'Unit B', location: '', listedSince: null, source: 'manual' },
    ],
  });
  const ev = (id: string, key = 'unit-a') => ({ id, feedKey: key, channel: 'airbnb' as const, summary: 'Reserved', checkIn: '2026-12-05', checkOut: '2026-12-08', maybeBlock: false });
  const payload = (events: ReturnType<typeof ev>[], ok = true): FeedPayload => ({
    generatedAt: 'x',
    feeds: [{ key: 'unit-a', channel: 'airbnb', ok, eventCount: events.length }],
    events,
  });

  it('adds matched events once and reports unmatched keys', () => {
    const r1 = mergeFeed(base(), payload([ev('e1'), ev('e2', 'unit-z')]), 'now');
    expect(r1.added).toBe(1);
    expect(r1.unmatchedKeys).toEqual(['unit-z']);
    expect(r1.db.synced[0]).toMatchObject({ propertyId: 'p1', uid: 'e1', state: 'pending', origin: 'nightly', channel: 'airbnb' });
    const r2 = mergeFeed(r1.db, payload([ev('e1')]), 'later');
    expect(r2.added).toBe(0);
  });

  it('does not bring back dismissed or accepted events', () => {
    const d = mergeFeed(base(), payload([ev('e1')]), 'now').db;
    d.synced[0] = { ...d.synced[0], state: 'dismissed' };
    expect(mergeFeed(d, payload([ev('e1')]), 'later').added).toBe(0);
  });

  it('removes pending events that vanished from a successful feed, but not from a failed one', () => {
    const d = mergeFeed(base(), payload([ev('e1')]), 'now').db;
    expect(mergeFeed(d, payload([], false), 'later').db.synced).toHaveLength(1);
    expect(mergeFeed(d, payload([]), 'later').db.synced).toHaveLength(0);
  });
});
