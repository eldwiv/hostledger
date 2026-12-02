import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { addDays, localToday } from '../lib/dates';
import { formatMoney } from '../lib/format';
import { missingRecurringCharges } from '../lib/recurring';
import { assignReceiptNumbers, migratePayments, syncBookingInvoices } from '../lib/bookingPayments';
import { decryptFeed, FEED_PATH, mergeFeed, WrongPassphraseError, type EncryptedFeed, type FeedPayload } from '../lib/syncFeed';
import type { Db, ISODate, Settings, SyncStatus } from '../lib/types';
import { buildDemoData } from './demo';
import { SaveError } from './store';
import { loadDb, saveDb } from './storage';

type Status = 'loading' | 'error' | 'ready';

interface DataApi {
  status: Status;
  error: string | null;
  db: Db | null;
  today: ISODate;
  retry: () => void;
  /** Applies a change to the workspace and persists it. */
  update: (fn: (db: Db) => Db) => void;
  updateSettings: (patch: Partial<Settings>) => void;
  saveError: string | null;
  loadDemo: () => void;
  clearDemo: () => void;
  hasDemo: boolean;
  money: (v: number | null | undefined, opts?: { compact?: boolean }) => string;
  /** Fetches the encrypted nightly feed and adds new stays to the review queue. */
  syncNow: () => Promise<void>;
  syncing: boolean;
}

/** Fetches and decrypts the nightly feed. Returns the payload, or a failed status. */
export async function fetchSyncFeed(passphrase: string, fetchImpl: typeof fetch = fetch): Promise<{ payload: FeedPayload } | { error: string }> {
  if (!passphrase) return { error: 'Enter your sync passphrase in Settings.' };
  let res: Response;
  try {
    res = await fetchImpl(`${import.meta.env.BASE_URL}${FEED_PATH}`, { cache: 'no-store' });
  } catch {
    return { error: 'Could not reach the sync feed. Check your connection.' };
  }
  if (res.status === 404) return { error: 'No sync feed is published yet. Add the GitHub secrets and run the workflow.' };
  if (!res.ok) return { error: `The sync feed returned HTTP ${res.status}.` };
  try {
    return { payload: await decryptFeed((await res.json()) as EncryptedFeed, passphrase) };
  } catch (e) {
    return { error: e instanceof WrongPassphraseError ? e.message : 'The sync feed could not be read.' };
  }
}

/** Merges a feed into the workspace and records the outcome in settings.lastSync. */
export function applySync(db: Db, result: { payload: FeedPayload } | { error: string }, nowIso: string): Db {
  if ('error' in result) {
    const status: SyncStatus = { checkedAt: nowIso, generatedAt: null, ok: false, message: result.error, feeds: [], added: 0 };
    return { ...db, settings: { ...db.settings, lastSync: status } };
  }
  const { payload } = result;
  const merged = mergeFeed(db, payload, nowIso);
  const failed = payload.feeds.filter((f) => !f.ok).length;
  const parts = [`${merged.added} new stay(s) added for review.`];
  if (failed) parts.push(`${failed} calendar(s) failed on the last run.`);
  if (merged.unmatchedKeys.length) parts.push(`No property has sync key: ${merged.unmatchedKeys.join(', ')}.`);
  const status: SyncStatus = {
    checkedAt: nowIso,
    generatedAt: payload.generatedAt,
    ok: failed === 0,
    message: parts.join(' '),
    feeds: payload.feeds,
    added: merged.added,
  };
  return { ...merged.db, settings: { ...merged.db.settings, lastSync: status } };
}

const Ctx = createContext<DataApi | null>(null);

/** Generates any recurring-charge occurrences that are due up to today. */
export function withRecurring(db: Db, today: ISODate): Db {
  const missing = missingRecurringCharges(db.recurring, db.charges, today);
  return missing.length ? { ...db, charges: [...db.charges, ...missing] } : db;
}

export function DataProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [db, setDb] = useState<Db | null>(null);
  const [today] = useState(() => localToday());
  const attempt = useRef(0);
  const [syncing, setSyncing] = useState(false);
  const autoSynced = useRef(false);
  const dbRef = useRef<Db | null>(null);
  dbRef.current = db;

  const load = useCallback(() => {
    const id = ++attempt.current;
    setStatus('loading');
    setError(null);
    loadDb()
      .then((d) => {
        if (id !== attempt.current) return;
        // Bookings saved before payments existed get one payment for their full total; saved once.
        const migrated = migratePayments(d, today);
        // Receipt numbers are permanent per payment; invoices made from bookings follow them.
        const next = syncBookingInvoices(assignReceiptNumbers(withRecurring(migrated.db, today), today), new Date().toISOString(), today);
        if (migrated.changed) {
          // A failure is shown on the next save attempt.
          saveDb(next).catch(() => undefined);
        }
        setDb(next);
        setStatus('ready');
      })
      .catch((e: unknown) => {
        if (id !== attempt.current) return;
        setError(e instanceof Error ? e.message : 'Could not load your data.');
        setStatus('error');
      });
  }, [today]);

  useEffect(load, [load]);

  /** Saves in the background; the banner shows the latest failure and clears on the next success. */
  const persist = useCallback((next: Db) => {
    saveDb(next).then(
      () => setSaveError(null),
      (e: unknown) => setSaveError(e instanceof SaveError ? e.message : 'Changes could not be saved.'),
    );
  }, []);

  const commit = useCallback(
    (next: Db) => {
      setDb(next);
      persist(next);
    },
    [persist],
  );

  const update = useCallback(
    (fn: (db: Db) => Db) => {
      setDb((cur) => {
        if (!cur) return cur;
        // Invoices created from a booking follow its payments.
        const next = syncBookingInvoices(assignReceiptNumbers(withRecurring(fn(cur), today), today), new Date().toISOString(), today);
        persist(next);
        return next;
      });
    },
    [today, persist],
  );

  const updateSettings = useCallback((patch: Partial<Settings>) => update((d) => ({ ...d, settings: { ...d.settings, ...patch } })), [update]);

  const loadDemo = useCallback(() => {
    if (!db) return;
    const demo = buildDemoData(today);
    const strip = <T extends { source: string }>(xs: T[]) => xs.filter((x) => x.source !== 'demo');
    let next: Db = {
      ...db,
      properties: [...strip(db.properties), ...demo.properties],
      bookings: [...strip(db.bookings), ...demo.bookings],
      charges: [...strip(db.charges), ...demo.charges],
      recurring: [...strip(db.recurring), ...demo.recurring],
      cleaners: [...strip(db.cleaners), ...demo.cleaners],
    };
    next = syncBookingInvoices(assignReceiptNumbers(migratePayments(withRecurring(next, today), today).db, today), new Date().toISOString(), today);
    const paidBefore = addDays(today, -20);
    next = { ...next, charges: next.charges.map((c) => (c.source === 'demo' && c.recurringId && c.dueDate < paidBefore ? { ...c, paid: true } : c)) };
    commit(next);
  }, [db, today, commit]);

  const clearDemo = useCallback(() => {
    if (!db) return;
    const strip = <T extends { source: string }>(xs: T[]) => xs.filter((x) => x.source !== 'demo');
    const keepProps = new Set(strip(db.properties).map((p) => p.id));
    commit({
      ...db,
      properties: strip(db.properties),
      bookings: strip(db.bookings).filter((b) => keepProps.has(b.propertyId)),
      charges: strip(db.charges),
      recurring: strip(db.recurring),
      cleaners: strip(db.cleaners),
      synced: db.synced.filter((s) => keepProps.has(s.propertyId)),
    });
  }, [db, commit]);

  const syncNow = useCallback(async () => {
    const pass = dbRef.current?.settings.syncPassphrase ?? '';
    setSyncing(true);
    try {
      const result = await fetchSyncFeed(pass);
      // Merge into the latest state so edits made while fetching are kept.
      update((d) => applySync(d, result, new Date().toISOString()));
    } finally {
      setSyncing(false);
    }
  }, [update]);

  useEffect(() => {
    if (status === 'ready' && !autoSynced.current && db?.settings.syncPassphrase) {
      autoSynced.current = true;
      void syncNow();
    }
  }, [status, db?.settings.syncPassphrase, syncNow]);

  const currency = db?.settings.currency ?? 'KES';
  const money = useCallback((v: number | null | undefined, opts?: { compact?: boolean }) => formatMoney(v, currency, opts), [currency]);

  const hasDemo = useMemo(
    () => !!db && [db.properties, db.bookings, db.charges, db.recurring, db.cleaners].some((xs) => xs.some((x) => x.source === 'demo')),
    [db],
  );

  const value = useMemo<DataApi>(
    () => ({ status, error, db, today, retry: load, update, updateSettings, saveError, loadDemo, clearDemo, hasDemo, money, syncNow, syncing }),
    [status, error, db, today, load, update, updateSettings, saveError, loadDemo, clearDemo, hasDemo, money, syncNow, syncing],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useData(): DataApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useData must be used inside DataProvider');
  return v;
}

/** For pages that only render once data is ready. */
export function useReadyDb(): Db {
  const { db } = useData();
  if (!db) throw new Error('Data not ready');
  return db;
}
