import { emptyDb, DEFAULT_SETTINGS, type Db } from '../lib/types';

/** Brings any saved or imported workspace document up to the current shape. */
export function migrate(raw: unknown): Db {
  const base = emptyDb();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<Db>;
  return {
    ...base,
    ...r,
    version: 1,
    settings: {
      ...DEFAULT_SETTINGS,
      ...(r.settings ?? {}),
      invoice: { ...DEFAULT_SETTINGS.invoice, ...(r.settings?.invoice ?? {}) },
    },
  };
}
