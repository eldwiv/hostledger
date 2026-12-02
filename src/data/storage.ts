import type { Db } from '../lib/types';
import { migrate } from './migrate';
import { SaveError, type Store } from './store';

export { migrate };

/**
 * Persistence. By default the whole workspace is one JSON document in localStorage, as before.
 * With host accounts switched on (src/data/accounts.ts), the sign-in gate swaps in the account store
 * (src/data/remoteStore.ts) and the same loadDb / saveDb calls go to the server instead.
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

/** Today's behaviour: the workspace is one JSON document in this browser's localStorage. */
export const browserStore: Store = {
  kind: 'browser',
  async load() {
    await delay(350);
    const text = localStorage.getItem(STORAGE_KEY);
    return migrate(text ? JSON.parse(text) : null);
  },
  async save(db) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    } catch {
      throw new SaveError('Changes could not be saved to this browser (storage may be full or blocked).');
    }
  },
  retry: async () => undefined,
  hasUnsaved: () => false,
};

let store: Store = browserStore;

/** Set by the sign-in gate when host accounts are on; null goes back to this browser's storage. */
export function setStore(next: Store | null) {
  store = next ?? browserStore;
}

export function currentStore(): Store {
  return store;
}

export async function loadDb(): Promise<Db> {
  const mode = getSimulateMode();
  if (mode !== 'off') {
    await delay(350);
    if (mode === 'once') setSimulateMode('off');
    throw new Error('Simulated failure: the data source did not respond.');
  }
  return store.load();
}

export function saveDb(db: Db): Promise<void> {
  return store.save(db);
}
