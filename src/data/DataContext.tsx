import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { addDays, localToday } from '../lib/dates';
import { formatMoney } from '../lib/format';
import { missingRecurringCharges } from '../lib/recurring';
import type { Db, ISODate, Settings } from '../lib/types';
import { buildDemoData } from './demo';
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

  const load = useCallback(() => {
    const id = ++attempt.current;
    setStatus('loading');
    setError(null);
    loadDb()
      .then((d) => {
        if (id !== attempt.current) return;
        setDb(withRecurring(d, today));
        setStatus('ready');
      })
      .catch((e: unknown) => {
        if (id !== attempt.current) return;
        setError(e instanceof Error ? e.message : 'Could not load your data.');
        setStatus('error');
      });
  }, [today]);

  useEffect(load, [load]);

  const commit = useCallback((next: Db) => {
    setDb(next);
    try {
      saveDb(next);
      setSaveError(null);
    } catch {
      setSaveError('Changes could not be saved to this browser (storage may be full or blocked).');
    }
  }, []);

  const update = useCallback(
    (fn: (db: Db) => Db) => {
      setDb((cur) => {
        if (!cur) return cur;
        const next = withRecurring(fn(cur), today);
        try {
          saveDb(next);
          setSaveError(null);
        } catch {
          setSaveError('Changes could not be saved to this browser (storage may be full or blocked).');
        }
        return next;
      });
    },
    [today],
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
    next = withRecurring(next, today);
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

  const currency = db?.settings.currency ?? 'KES';
  const money = useCallback((v: number | null | undefined, opts?: { compact?: boolean }) => formatMoney(v, currency, opts), [currency]);

  const hasDemo = useMemo(
    () => !!db && [db.properties, db.bookings, db.charges, db.recurring, db.cleaners].some((xs) => xs.some((x) => x.source === 'demo')),
    [db],
  );

  const value = useMemo<DataApi>(
    () => ({ status, error, db, today, retry: load, update, updateSettings, saveError, loadDemo, clearDemo, hasDemo, money }),
    [status, error, db, today, load, update, updateSettings, saveError, loadDemo, clearDemo, hasDemo, money],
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
