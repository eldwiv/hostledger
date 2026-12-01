import { useState } from 'react';
import { Field } from '../components/Modal';
import { PageHeader, Panel } from '../components/Panels';
import { useData, useReadyDb } from '../data/DataContext';
import { getSimulateMode, setSimulateMode, STORAGE_KEY } from '../data/storage';
import { CURRENCIES } from '../lib/format';
import { emptyDb, type ThemePref } from '../lib/types';
import { MIN_PASSPHRASE } from '../lib/syncFeed';

function SyncPanel() {
  const db = useReadyDb();
  const { updateSettings, syncNow, syncing } = useData();
  const [pass, setPass] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const keyed = db.properties.filter((p) => p.syncKey);
  const configured = !!db.settings.syncPassphrase;
  return (
    <Panel
      title="Calendar sync"
      info="A scheduled GitHub Action fetches your iCal URLs every night and publishes them encrypted. This browser decrypts them with your passphrase."
    >
      <p className="muted small">
        Status: {configured ? 'passphrase saved in this browser' : 'not set up'}. {keyed.length} of {db.properties.length} properties have a sync key (set it on
        each property). Setup steps are in the README.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (pass.length < MIN_PASSPHRASE) return setErr(`Use at least ${MIN_PASSPHRASE} characters, the same as the SYNC_PASSPHRASE secret.`);
          setErr(null);
          updateSettings({ syncPassphrase: pass });
          setPass('');
          setTimeout(() => void syncNow(), 0);
        }}
      >
        <Field label={configured ? 'Replace sync passphrase' : 'Sync passphrase'} htmlFor="s-sync" hint="Stored only in this browser. Never shared.">
          <input id="s-sync" type="password" autoComplete="off" value={pass} onChange={(e) => setPass(e.target.value)} />
        </Field>
        {err && (
          <p className="form-error" role="alert">
            {err}
          </p>
        )}
        <div className="form-actions">
          {configured && (
            <button type="button" className="btn" onClick={() => updateSettings({ syncPassphrase: '', lastSync: null })}>
              Forget passphrase
            </button>
          )}
          {configured && (
            <button type="button" className="btn" disabled={syncing} onClick={() => void syncNow()}>
              {syncing ? 'Checking…' : 'Check now'}
            </button>
          )}
          <button type="submit" className="btn btn-primary">
            Save passphrase
          </button>
        </div>
      </form>
      {db.settings.lastSync && (
        <p className={`small ${db.settings.lastSync.ok ? '' : 'neg'}`} role="status">
          Last check: {db.settings.lastSync.message}
        </p>
      )}
    </Panel>
  );
}

export function Settings() {
  const db = useReadyDb();
  const { updateSettings, update, hasDemo, loadDemo, clearDemo } = useData();
  const s = db.settings;
  const [profile, setProfile] = useState({ workspaceName: s.workspaceName, userName: s.userName, userEmail: s.userEmail });
  const [saved, setSaved] = useState(false);
  const [sim, setSim] = useState(getSimulateMode());

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'hostledger-export.json';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="page">
      <PageHeader title="Settings" subtitle="Workspace, display and estimate preferences. Everything is stored in this browser." />
      <div className="settings-grid">
        <Panel title="Workspace & profile">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              updateSettings({ workspaceName: profile.workspaceName.trim() || 'My workspace', userName: profile.userName.trim(), userEmail: profile.userEmail.trim() });
              setSaved(true);
            }}
          >
            <Field label="Workspace name" htmlFor="s-ws">
              <input id="s-ws" value={profile.workspaceName} onChange={(e) => (setSaved(false), setProfile({ ...profile, workspaceName: e.target.value }))} />
            </Field>
            <Field label="Your name" htmlFor="s-name" hint="Shown in the account menu. There are no accounts or sign-in yet.">
              <input id="s-name" value={profile.userName} onChange={(e) => (setSaved(false), setProfile({ ...profile, userName: e.target.value }))} />
            </Field>
            <Field label="Email" htmlFor="s-email">
              <input id="s-email" type="email" value={profile.userEmail} onChange={(e) => (setSaved(false), setProfile({ ...profile, userEmail: e.target.value }))} />
            </Field>
            <div className="form-actions">
              {saved && (
                <span className="form-ok" role="status">
                  Saved
                </span>
              )}
              <button type="submit" className="btn btn-primary">
                Save profile
              </button>
            </div>
          </form>
        </Panel>

        <Panel title="Display">
          <Field label="Currency" htmlFor="s-cur" hint="Amounts are not converted: no exchange-rate source is connected. Pick the currency you record amounts in.">
            <select id="s-cur" className="select" value={s.currency} onChange={(e) => updateSettings({ currency: e.target.value })}>
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
          <fieldset className="radio-group">
            <legend>Theme</legend>
            {(['system', 'light', 'dark'] as ThemePref[]).map((t) => (
              <div key={t} className="checkbox">
                <input type="radio" id={`th-${t}`} name="theme" checked={s.theme === t} onChange={() => updateSettings({ theme: t })} />
                <label htmlFor={`th-${t}`}>{t === 'system' ? 'Match system' : t === 'light' ? 'Light' : 'Dark'}</label>
              </div>
            ))}
          </fieldset>
        </Panel>

        <Panel title="Tax estimate" info="Used for the estimated tax in Net profit, Payables and the Taxes page. Not tax advice.">
          <Field label="Estimated tax rate (%)" htmlFor="s-tax" hint="Default 0%.">
            <input
              id="s-tax"
              type="number"
              min="0"
              max="100"
              step="0.1"
              value={s.taxRate}
              onChange={(e) => {
                const v = Number(e.target.value);
                updateSettings({ taxRate: Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 0 });
              }}
            />
          </Field>
          <Field label="Apply the rate to" htmlFor="s-basis">
            <select id="s-basis" className="select" value={s.taxBasis} onChange={(e) => updateSettings({ taxBasis: e.target.value as 'gross' | 'profit' })}>
              <option value="gross">Gross revenue</option>
              <option value="profit">Profit before tax (revenue − charges)</option>
            </select>
          </Field>
        </Panel>

        <SyncPanel />

        <Panel title="Data">
          <p className="muted small">Your data lives in this browser's local storage (key “{STORAGE_KEY}”). Clearing site data deletes it.</p>
          <div className="row-gap">
            {hasDemo ? (
              <button type="button" className="btn" onClick={clearDemo}>
                Clear demo data
              </button>
            ) : (
              <button type="button" className="btn" onClick={loadDemo}>
                Load demo data
              </button>
            )}
            <button type="button" className="btn" onClick={exportJson}>
              Export JSON
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                if (window.confirm('Delete ALL properties, bookings, charges, cleaners and settings in this browser? This cannot be undone.')) update(() => emptyDb());
              }}
            >
              Delete all data
            </button>
          </div>
        </Panel>

        <Panel title="Testing" info="Lets you check the error and retry states without breaking anything.">
          <div className="checkbox">
            <input
              id="s-sim"
              type="checkbox"
              checked={sim === 'once'}
              onChange={(e) => {
                const m = e.target.checked ? 'once' : 'off';
                setSimulateMode(m);
                setSim(m);
              }}
            />
            <label htmlFor="s-sim">Make the next data load fail (reload the page to see it; Retry recovers)</label>
          </div>
        </Panel>
      </div>
    </div>
  );
}
