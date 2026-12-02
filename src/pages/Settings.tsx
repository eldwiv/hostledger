import { useState } from 'react';
import { useAccount } from '../auth/AuthGate';
import { Field } from '../components/Modal';
import { PageHeader, Panel } from '../components/Panels';
import { useData, useReadyDb } from '../data/DataContext';
import { getSimulateMode, setSimulateMode, STORAGE_KEY } from '../data/storage';
import { CURRENCIES } from '../lib/format';
import { emptyDb, type ThemePref } from '../lib/types';
import { MIN_PASSPHRASE } from '../lib/syncFeed';
import { ImportPanel } from './ImportPanel';

function BookingSettingsPanel() {
  const db = useReadyDb();
  const { updateSettings } = useData();
  const [pct, setPct] = useState(db.settings.depositPercent === null ? '' : String(db.settings.depositPercent));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <Panel title="Bookings" info="Direct bookings can take a deposit. Airbnb and Booking.com bookings are recorded as one platform payout instead.">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (pct.trim() === '') {
            updateSettings({ depositPercent: null });
            return setMsg({ ok: true, text: 'Saved. The deposit field will start empty.' });
          }
          const v = Number(pct);
          if (!Number.isFinite(v) || v <= 0 || v > 100) return setMsg({ ok: false, text: 'Enter a percentage between 1 and 100, or leave it empty.' });
          updateSettings({ depositPercent: v });
          setMsg({ ok: true, text: `Saved. New direct bookings will pre-fill a ${v}% deposit.` });
        }}
      >
        <Field label="Default deposit for direct bookings (%)" htmlFor="s-deposit" hint="Pre-fills “Deposit received” when you add a booking. Leave empty for no default.">
          <input id="s-deposit" inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} />
        </Field>
        {msg && (
          <p className={msg.ok ? 'form-ok' : 'form-error'} role={msg.ok ? 'status' : 'alert'}>
            {msg.text}
          </p>
        )}
        <div className="form-actions">
          <button type="submit" className="btn btn-primary">
            Save booking settings
          </button>
        </div>
      </form>
    </Panel>
  );
}

function InvoiceSettingsPanel() {
  const db = useReadyDb();
  const { updateSettings } = useData();
  const s = db.settings.invoice;
  const [f, setF] = useState({ ...s, nextNumber: String(s.nextNumber), termsDays: String(s.termsDays) });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <Panel title="Invoices" info="Printed on new invoices. Issued invoices keep the details they were issued with.">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const next = Number(f.nextNumber);
          const terms = Number(f.termsDays);
          if (!/^[A-Za-z0-9/_-]{0,12}$/.test(f.numberPrefix)) return setMsg({ ok: false, text: 'Prefix: up to 12 letters, digits, - / or _.' });
          if (!Number.isInteger(next) || next < 1) return setMsg({ ok: false, text: 'Next number must be a whole number, 1 or more.' });
          if (!Number.isInteger(terms) || terms < 0 || terms > 365) return setMsg({ ok: false, text: 'Payment terms: 0 to 365 days.' });
          updateSettings({
            invoice: { ...db.settings.invoice, businessName: f.businessName.trim(), businessDetails: f.businessDetails.trim(), paymentInstructions: f.paymentInstructions.trim(), numberPrefix: f.numberPrefix, nextNumber: next, termsDays: terms },
          });
          setMsg({ ok: true, text: 'Saved. Applies to drafts created from now on and to invoices issued from now on.' });
        }}
      >
        <Field label="Business name" htmlFor="iv-name" hint={`Defaults to the workspace name (${db.settings.workspaceName}).`}>
          <input id="iv-name" value={f.businessName} onChange={(e) => setF({ ...f, businessName: e.target.value })} />
        </Field>
        <Field label="Business details" htmlFor="iv-details" hint="Address, phone, email, and a tax registration number if you need one (requirements depend on where you operate).">
          <textarea id="iv-details" rows={3} value={f.businessDetails} onChange={(e) => setF({ ...f, businessDetails: e.target.value })} />
        </Field>
        <Field label="Default payment instructions" htmlFor="iv-pay" hint="e.g. M-Pesa paybill and account, or bank details.">
          <textarea id="iv-pay" rows={3} value={f.paymentInstructions} onChange={(e) => setF({ ...f, paymentInstructions: e.target.value })} />
        </Field>
        <div className="form-grid">
          <Field label="Number prefix" htmlFor="iv-prefix">
            <input id="iv-prefix" value={f.numberPrefix} onChange={(e) => setF({ ...f, numberPrefix: e.target.value })} />
          </Field>
          <Field label="Next number" htmlFor="iv-next" hint="Numbers already used are skipped.">
            <input id="iv-next" inputMode="numeric" value={f.nextNumber} onChange={(e) => setF({ ...f, nextNumber: e.target.value })} />
          </Field>
          <Field label="Payment terms (days)" htmlFor="iv-terms">
            <input id="iv-terms" inputMode="numeric" value={f.termsDays} onChange={(e) => setF({ ...f, termsDays: e.target.value })} />
          </Field>
        </div>
        {msg && (
          <p className={msg.ok ? 'form-ok' : 'form-error'} role={msg.ok ? 'status' : 'alert'}>
            {msg.text}
          </p>
        )}
        <div className="form-actions">
          <button type="submit" className="btn btn-primary">
            Save invoice settings
          </button>
        </div>
      </form>
    </Panel>
  );
}

function SyncPanel() {
  const db = useReadyDb();
  const { updateSettings, syncNow, syncing } = useData();
  const [pass, setPass] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const keyed = db.properties.filter((p) => p.syncKey);
  const configured = !!db.settings.syncPassphrase;
  const where = useAccount() ? 'on this device' : 'in this browser';
  return (
    <Panel
      title="Calendar sync"
      info="A scheduled GitHub Action fetches your iCal URLs every night and publishes them encrypted. This browser decrypts them with your passphrase."
    >
      <p className="muted small">
        Status: {configured ? `passphrase saved ${where}` : 'not set up'}. {keyed.length} of {db.properties.length} properties have a sync key (set it on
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
        <Field label={configured ? 'Replace sync passphrase' : 'Sync passphrase'} htmlFor="s-sync" hint={`Stored only ${where}. Never sent to your account or shared.`}>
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
  const account = useAccount();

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
      <PageHeader
        title="Settings"
        subtitle={`Workspace, display and estimate preferences. ${account ? 'Saved to your HostLedger account.' : 'Everything is stored in this browser.'}`}
      />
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
            <Field label="Your name" htmlFor="s-name" hint={account ? 'Shown in the account menu.' : 'Shown in the account menu. There are no accounts or sign-in yet.'}>
              <input id="s-name" value={profile.userName} onChange={(e) => (setSaved(false), setProfile({ ...profile, userName: e.target.value }))} />
            </Field>
            <Field label="Email" htmlFor="s-email" hint={account ? `You sign in with ${account.email}. This field does not change that.` : undefined}>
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

        <BookingSettingsPanel />

        <InvoiceSettingsPanel />

        <SyncPanel />

        <Panel title="Data">
          <p className="muted small">
            {account
              ? 'Your data is saved to your HostLedger account. Export JSON downloads a copy to this device.'
              : `Your data lives in this browser's local storage (key “${STORAGE_KEY}”). Clearing site data deletes it.`}
          </p>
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
                const where = account ? 'in your HostLedger account' : 'in this browser';
                if (window.confirm(`Delete ALL properties, bookings, charges, cleaners and settings ${where}? This cannot be undone.`)) update(() => emptyDb());
              }}
            >
              Delete all data
            </button>
          </div>
        </Panel>

        {account && <ImportPanel />}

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
