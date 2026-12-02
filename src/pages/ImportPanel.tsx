import { useRef, useState } from 'react';
import { Panel } from '../components/Panels';
import { useData, useReadyDb } from '../data/DataContext';
import { parseImport } from '../data/importData';
import { SaveError } from '../data/store';
import { saveDb, STORAGE_KEY } from '../data/storage';

const IMPORTED_KEY = 'hostledger:imported';

function browserCopy(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * "Import my data" (accounts on only). Reads a Settings → Export JSON file, or the copy this browser
 * kept from before sign-in, runs it through migrate and replaces the account's workspace. The browser
 * copy stays until the host says the import worked. The sync passphrase stays on this device.
 */
export function ImportPanel() {
  const db = useReadyDb();
  const { retry } = useData();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imported] = useState(() => sessionStorage.getItem(IMPORTED_KEY) === '1');
  const [hasCopy, setHasCopy] = useState(() => browserCopy() !== null);

  const run = async (text: string, source: string) => {
    setError(null);
    let parsed;
    try {
      parsed = parseImport(text);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That file could not be read.');
      return;
    }
    const { properties, bookings, invoices } = parsed.counts;
    const ok = window.confirm(
      `Replace everything in your HostLedger account with ${source}? It has ${properties} properties, ${bookings} bookings and ${invoices} invoices. What is in your account now will be overwritten.`,
    );
    if (!ok) return;
    setBusy(true);
    try {
      const syncPassphrase = db.settings.syncPassphrase || parsed.passphrase;
      await saveDb({ ...parsed.db, settings: { ...parsed.db.settings, syncPassphrase } });
    } catch (e) {
      setBusy(false);
      setError(e instanceof SaveError ? e.message : 'The import could not be saved to your account.');
      return;
    }
    sessionStorage.setItem(IMPORTED_KEY, '1');
    // Reload through the normal loading steps, so the imported data is prepared like any other.
    retry();
  };

  const removeCopy = () => {
    if (!window.confirm('Remove the HostLedger data this browser kept from before you signed in? Your account is not affected.')) return;
    localStorage.removeItem(STORAGE_KEY);
    sessionStorage.removeItem(IMPORTED_KEY);
    setHasCopy(false);
  };

  return (
    <Panel title="Import my data" info="Moves data you kept before accounts existed into your account. Your sync passphrase is never sent to your account.">
      {imported && (
        <p className="form-ok" role="status">
          Imported. Check your properties, bookings and invoices{hasCopy ? ', then remove the copy in this browser below.' : '.'}
        </p>
      )}
      <p className="muted small">
        Choose the <strong>hostledger-export.json</strong> file from Settings → Export JSON. It replaces everything in your account.
      </p>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void file.text().then((t) => run(t, `“${file.name}”`));
        }}
      />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="row-gap">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => fileRef.current?.click()}>
          {busy ? 'Importing…' : 'Import from file'}
        </button>
        {hasCopy && (
          <button type="button" className="btn" disabled={busy} onClick={() => void run(browserCopy() ?? '', 'the data this browser kept')}>
            Import from this browser
          </button>
        )}
        {hasCopy && (
          <button type="button" className="btn btn-danger" disabled={busy} onClick={removeCopy}>
            It worked: remove browser copy
          </button>
        )}
      </div>
      {hasCopy && <p className="muted small">This browser still has data from before you signed in. It stays here until you remove it.</p>}
    </Panel>
  );
}
