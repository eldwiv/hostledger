/**
 * Nightly iCal sync: shared by the GitHub Actions job (scripts/sync-ical.ts) and the browser.
 * The job fetches calendar URLs, keeps only dates + a short summary, and encrypts the result with
 * AES-GCM using a key derived (PBKDF2-SHA256) from a passphrase. The browser decrypts it and adds
 * new stays to the Synced bookings review queue. Uses Web Crypto, available in Node 20+ and browsers.
 */
import { addDays, overlapDays } from './dates';
import { parseIcal } from './ical';
import type { Channel, Db, ISODate, SyncedEvent } from './types';

export const FEED_PATH = 'sync/feed.json';
export const MIN_PASSPHRASE = 16;
const ITERATIONS = 310_000;

export interface FeedEvent {
  id: string;
  feedKey: string;
  channel: Channel;
  summary: string;
  checkIn: ISODate;
  checkOut: ISODate;
  maybeBlock: boolean;
}

export interface FeedStatus {
  key: string;
  channel: Channel;
  ok: boolean;
  error?: string;
  eventCount: number;
}

export interface FeedPayload {
  generatedAt: string;
  feeds: FeedStatus[];
  events: FeedEvent[];
}

export interface EncryptedFeed {
  v: 1;
  alg: 'AES-GCM-256/PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  data: string;
}

export interface FeedConfig {
  key: string;
  url: string;
  channel?: Channel;
}

const CHANNELS: Channel[] = ['airbnb', 'booking', 'direct', 'other'];

function b64(bytes: Uint8Array): string {
  let s = '';
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s);
}
function unb64(s: string): Uint8Array {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptFeed(payload: FeedPayload, passphrase: string): Promise<EncryptedFeed> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, ITERATIONS);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(payload)));
  return { v: 1, alg: 'AES-GCM-256/PBKDF2-SHA256', iterations: ITERATIONS, salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(ct)) };
}

export class WrongPassphraseError extends Error {
  constructor() {
    super('The passphrase does not match the sync feed.');
  }
}

export async function decryptFeed(feed: EncryptedFeed, passphrase: string): Promise<FeedPayload> {
  if (feed?.v !== 1) throw new Error('Unrecognised sync feed format.');
  const key = await deriveKey(passphrase, unb64(feed.salt), feed.iterations);
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(feed.iv) as BufferSource }, key, unb64(feed.data) as BufferSource);
  } catch {
    throw new WrongPassphraseError();
  }
  return JSON.parse(new TextDecoder().decode(plain)) as FeedPayload;
}

async function sha(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 24);
}

/** Owner blocks / unavailable dates. Booking.com may label real stays this way too, so it's only a hint. */
const BLOCK_HINT = /not available|blocked|closed|unavailable/i;

/**
 * Turns one calendar into feed events. Descriptions (which can hold reservation codes and phone
 * digits) are dropped; UIDs are hashed. Stays that ended more than `keepDays` ago are skipped.
 */
export async function eventsFromIcal(cfg: FeedConfig, ics: string, today: ISODate, keepDays = 60): Promise<FeedEvent[]> {
  const channel = cfg.channel && CHANNELS.includes(cfg.channel) ? cfg.channel : 'other';
  const cutoff = addDays(today, -keepDays);
  const out: FeedEvent[] = [];
  for (const e of parseIcal(ics)) {
    if (e.end < cutoff) continue;
    out.push({
      id: await sha(`${cfg.key}|${e.uid}`),
      feedKey: cfg.key,
      channel,
      summary: e.summary.slice(0, 60),
      checkIn: e.start,
      checkOut: e.end,
      maybeBlock: BLOCK_HINT.test(e.summary),
    });
  }
  return out;
}

export function parseFeedConfig(json: string): FeedConfig[] {
  const raw: unknown = JSON.parse(json);
  if (!Array.isArray(raw)) throw new Error('ICAL_FEEDS must be a JSON array.');
  return raw.map((r, i) => {
    const o = r as Record<string, unknown>;
    if (typeof o.key !== 'string' || !o.key.trim()) throw new Error(`Feed #${i + 1}: "key" is required.`);
    if (typeof o.url !== 'string' || !/^https:\/\//.test(o.url)) throw new Error(`Feed #${i + 1}: "url" must start with https://.`);
    return { key: o.key.trim().toLowerCase(), url: o.url, channel: typeof o.channel === 'string' ? (o.channel as Channel) : undefined };
  });
}

export function normaliseKey(k: string | undefined): string {
  return (k ?? '').trim().toLowerCase();
}

/**
 * Adds feed events to the review queue. An event is matched to the property whose syncKey equals
 * its feed key. Events already seen (pending, accepted or dismissed) are not added again. Pending
 * events that vanished from a feed that synced successfully are removed (cancelled before review).
 */
export function mergeFeed(db: Db, payload: FeedPayload, nowIso: string): { db: Db; added: number; unmatchedKeys: string[] } {
  const byKey = new Map(db.properties.filter((p) => normaliseKey(p.syncKey)).map((p) => [normaliseKey(p.syncKey), p.id]));
  const okKeys = new Set(payload.feeds.filter((f) => f.ok).map((f) => f.key));
  const seen = new Set(db.synced.map((s) => `${s.propertyId}|${s.uid}`));
  const present = new Set(payload.events.map((e) => e.id));
  const unmatched = new Set<string>();
  const added: SyncedEvent[] = [];
  for (const e of payload.events) {
    const propertyId = byKey.get(e.feedKey);
    if (!propertyId) {
      unmatched.add(e.feedKey);
      continue;
    }
    if (seen.has(`${propertyId}|${e.id}`)) continue;
    seen.add(`${propertyId}|${e.id}`);
    added.push({
      id: `nightly_${e.id}`,
      propertyId,
      uid: e.id,
      summary: e.summary,
      checkIn: e.checkIn,
      checkOut: e.checkOut,
      importedAt: nowIso,
      state: 'pending',
      origin: 'nightly',
      channel: e.channel,
      maybeBlock: e.maybeBlock,
    });
  }
  const keyOf = new Map(db.properties.map((p) => [p.id, normaliseKey(p.syncKey)]));
  const synced = db.synced.filter(
    (s) => !(s.origin === 'nightly' && s.state === 'pending' && okKeys.has(keyOf.get(s.propertyId) ?? '') && !present.has(s.uid)),
  );
  return { db: { ...db, synced: [...synced, ...added] }, added: added.length, unmatchedKeys: [...unmatched] };
}

/** True if the event overlaps a confirmed booking on the same property. */
export function overlapsBooking(db: Db, s: Pick<SyncedEvent, 'propertyId' | 'checkIn' | 'checkOut'>): boolean {
  return db.bookings.some((b) => b.propertyId === s.propertyId && b.status === 'confirmed' && overlapDays(b.checkIn, b.checkOut, s.checkIn, s.checkOut) > 0);
}
