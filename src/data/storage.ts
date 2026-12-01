import { emptyDb, DEFAULT_SETTINGS, type Db } from '../lib/types';

/**
 * Local persistence: the whole workspace is one JSON document in localStorage.
 * There is no backend. The async API (with a short delay) mirrors what a remote
 * data source would look like, so loading and error states are real.
 */
export const STORAGE_KEY = 'hostledger:v1';
const FAIL_KEY = 'hostledger:simulate-error';

export type SimulateMode = 'off' | 'once' | 'always';

export function getSimulateMode(): SimulateMode {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('simulateError');
    if (fromUrl === 'once' || fromUrl === 'always') {
      sessionStorage.setItem(FAIL_KEY, fromUrl);
      const url = new URL(window.location.href);
      url.searchParams.delete('simulateError');
      window.history.replaceState(null, '', url.toString());
    }
    const v = sessionStorage.getItem(FAIL_KEY);
    return v === 'once' || v === 'always' ? v : 'off';
  } catch {
    return 'off';
  }
}

export function setSimulateMode(mode: SimulateMode) {
  try {
    if (mode === 'off') sessionStorage.removeItem(FAIL_KEY);
    else sessionStorage.setItem(FAIL_KEY, mode);
  } catch {
    /* ignore */
  }
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

export async function loadDb(): Promise<Db> {
  await delay(350);
  const mode = getSimulateMode();
  if (mode !== 'off') {
    if (mode === 'once') setSimulateMode('off');
    throw new Error('Simulated failure: the data source did not respond.');
  }
  const text = localStorage.getItem(STORAGE_KEY);
  return migrate(text ? JSON.parse(text) : null);
}

export function saveDb(db: Db): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
}
