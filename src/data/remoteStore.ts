import type { Db } from '../lib/types';
import { migrate } from './migrate';
import { SaveError, type Store } from './store';

/** The two calls the app makes against the workspaces table. Kept narrow so it can be faked in tests. */
export interface WorkspaceApi {
  /** The signed-in host's workspace, or null if the account has none. */
  fetch(): Promise<{ data: unknown; updatedAt: string } | null>;
  /** Replaces the document if updated_at still matches. Returns the new updated_at, or null on a conflict. */
  update(data: Db, expectedUpdatedAt: string): Promise<string | null>;
}

/** Per-device values that must never be sent to the server. Today that is only the sync passphrase. */
export interface DeviceStore {
  getPassphrase(): string;
  setPassphrase(value: string): void;
}

export function deviceStore(accountId: string, storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = localStorage): DeviceStore {
  const key = `hostledger:device:${accountId}`;
  return {
    getPassphrase() {
      try {
        const v = (JSON.parse(storage.getItem(key) ?? '{}') as { syncPassphrase?: unknown }).syncPassphrase;
        return typeof v === 'string' ? v : '';
      } catch {
        return '';
      }
    },
    setPassphrase(value) {
      try {
        if (value) storage.setItem(key, JSON.stringify({ syncPassphrase: value }));
        else storage.removeItem(key);
      } catch {
        /* the passphrase then lasts only until reload; sync asks for it again */
      }
    },
  };
}

/** The copy of the workspace that may leave this device: same document, passphrase removed. */
export function forServer(db: Db): Db {
  return { ...db, settings: { ...db.settings, syncPassphrase: '' } };
}

export class ConflictError extends SaveError {
  constructor() {
    super(
      'This workspace was changed in another tab or on another device. Reload the page to get the latest version. Your recent changes here were not saved.',
    );
  }
}

const OFFLINE = 'Changes could not be saved to your account. Check your connection; they will be saved with your next change.';

/**
 * Saves to the account's workspace row. Saves run one at a time; while one is in flight, newer saves
 * collapse into the latest document (each save sends the whole document, so nothing is lost). A failed
 * save keeps its document and is retried by the next save or by retry().
 */
export function createRemoteStore(api: WorkspaceApi, device: DeviceStore): Store {
  let version: string | null = null;
  let latest: Db | null = null;
  let conflict = false;
  let chain: Promise<void> = Promise.resolve();
  let inFlight = false;

  const push = async () => {
    const doc = latest;
    if (!doc) return;
    latest = null;
    if (conflict) throw new ConflictError();
    if (version === null) throw new SaveError('Your workspace has not loaded yet, so this change was not saved.');
    let next: string | null;
    inFlight = true;
    try {
      next = await api.update(forServer(doc), version);
    } catch {
      latest ??= doc;
      throw new SaveError(OFFLINE);
    } finally {
      inFlight = false;
    }
    if (next === null) {
      conflict = true;
      throw new ConflictError();
    }
    version = next;
  };

  const enqueue = () => {
    const p = chain.then(push, push);
    chain = p.catch(() => undefined);
    return p;
  };

  return {
    kind: 'account',
    async load() {
      const row = await api.fetch().catch(() => {
        throw new Error('Could not reach your HostLedger account. Check your connection and try again.');
      });
      if (!row) throw new Error('No workspace was found for this account. Contact HostLedger support.');
      version = row.updatedAt;
      conflict = false;
      const db = migrate(row.data);
      return { ...db, settings: { ...db.settings, syncPassphrase: device.getPassphrase() } };
    },
    save(db) {
      device.setPassphrase(db.settings.syncPassphrase);
      latest = db;
      return enqueue();
    },
    retry() {
      return latest ? enqueue() : chain;
    },
    hasUnsaved: () => inFlight || latest !== null,
  };
}
