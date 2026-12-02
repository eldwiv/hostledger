import { describe, expect, it } from 'vitest';
import type { Db } from '../lib/types';
import { migrate } from './migrate';
import { ConflictError, createRemoteStore, deviceStore, type WorkspaceApi } from './remoteStore';
import { SaveError } from './store';

const PASS = 'a passphrase that is long enough';

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
}

/** A fake workspaces row with the same updated_at check as the database. */
function fakeApi(initial: unknown = null) {
  const row = { data: initial, updatedAt: 't0' };
  let n = 0;
  const sent: Db[] = [];
  let failNext = false;
  let gate: Promise<void> | null = null;
  const api: WorkspaceApi = {
    fetch: async () => ({ ...row }),
    async update(doc, expected) {
      if (gate) await gate;
      if (failNext) {
        failNext = false;
        throw new Error('network down');
      }
      if (expected !== row.updatedAt) return null;
      sent.push(doc);
      row.data = doc;
      row.updatedAt = `t${++n}`;
      return row.updatedAt;
    },
  };
  return {
    api,
    row,
    sent,
    failOnce: () => (failNext = true),
    hold: () => {
      let release!: () => void;
      gate = new Promise((r) => (release = r));
      return () => {
        gate = null;
        release();
      };
    },
  };
}

const withPass = (db: Db, p = PASS): Db => ({ ...db, settings: { ...db.settings, syncPassphrase: p } });

describe('remote store', () => {
  it('starts an empty account with an empty workspace', async () => {
    const store = createRemoteStore(fakeApi(null).api, deviceStore('a', memoryStorage()));
    expect((await store.load()).properties).toEqual([]);
  });

  it('never sends the sync passphrase, and keeps it on this device', async () => {
    const f = fakeApi(null);
    const storage = memoryStorage();
    const store = createRemoteStore(f.api, deviceStore('acct-1', storage));
    const db = await store.load();
    await store.save(withPass(db));
    expect(f.sent).toHaveLength(1);
    expect(JSON.stringify(f.sent)).not.toContain(PASS);
    expect(storage.m.get('hostledger:device:acct-1')).toContain(PASS);
    // Loading again (e.g. after reload) puts it back from this device only.
    const again = createRemoteStore(f.api, deviceStore('acct-1', storage));
    expect((await again.load()).settings.syncPassphrase).toBe(PASS);
    const otherDevice = createRemoteStore(f.api, deviceStore('acct-1', memoryStorage()));
    expect((await otherDevice.load()).settings.syncPassphrase).toBe('');
  });

  it('keeps saves in order and collapses the ones queued behind a slow save', async () => {
    const f = fakeApi(null);
    const store = createRemoteStore(f.api, deviceStore('a', memoryStorage()));
    const db = await store.load();
    const release = f.hold();
    const p1 = store.save({ ...db, settings: { ...db.settings, taxRate: 1 } });
    await new Promise((r) => setTimeout(r, 0)); // the first save is now in flight
    const p2 = store.save({ ...db, settings: { ...db.settings, taxRate: 2 } });
    const p3 = store.save({ ...db, settings: { ...db.settings, taxRate: 3 } });
    expect(store.hasUnsaved()).toBe(true);
    release();
    await Promise.all([p1, p2, p3]);
    expect(f.sent.map((d) => d.settings.taxRate)).toEqual([1, 3]);
    expect(f.row.data).toMatchObject({ settings: { taxRate: 3 } });
    expect(store.hasUnsaved()).toBe(false);
  });

  it('sends one request for saves made in the same moment', async () => {
    const f = fakeApi(null);
    const store = createRemoteStore(f.api, deviceStore('a', memoryStorage()));
    const db = await store.load();
    await Promise.all([1, 2, 3].map((taxRate) => store.save({ ...db, settings: { ...db.settings, taxRate } })));
    expect(f.sent.map((d) => d.settings.taxRate)).toEqual([3]);
  });

  it('keeps a failed save and sends it on retry', async () => {
    const f = fakeApi(null);
    const store = createRemoteStore(f.api, deviceStore('a', memoryStorage()));
    const db = await store.load();
    f.failOnce();
    await expect(store.save({ ...db, settings: { ...db.settings, taxRate: 7 } })).rejects.toBeInstanceOf(SaveError);
    expect(store.hasUnsaved()).toBe(true);
    await store.retry();
    expect(f.row.data).toMatchObject({ settings: { taxRate: 7 } });
    expect(store.hasUnsaved()).toBe(false);
  });

  it('stops on a conflict instead of overwriting another device', async () => {
    const f = fakeApi(migrate({ settings: { taxRate: 5 } }));
    const store = createRemoteStore(f.api, deviceStore('a', memoryStorage()));
    const db = await store.load();
    f.row.updatedAt = 'changed-elsewhere';
    f.row.data = migrate({ settings: { taxRate: 9 } });
    await expect(store.save(db)).rejects.toBeInstanceOf(ConflictError);
    await expect(store.save(db)).rejects.toBeInstanceOf(ConflictError);
    expect(f.row.data).toMatchObject({ settings: { taxRate: 9 } });
    // Reloading picks up the other device's version and saving works again.
    await store.load();
    await store.save(db);
    expect(f.row.data).toMatchObject({ settings: { taxRate: 5 } });
  });

  it('reports load failures and a missing workspace clearly', async () => {
    const down = createRemoteStore({ fetch: () => Promise.reject(new Error('x')), update: async () => null }, deviceStore('a', memoryStorage()));
    await expect(down.load()).rejects.toThrow('Could not reach your HostLedger account');
    const none = createRemoteStore({ fetch: async () => null, update: async () => null }, deviceStore('a', memoryStorage()));
    await expect(none.load()).rejects.toThrow('No workspace was found');
  });
});
