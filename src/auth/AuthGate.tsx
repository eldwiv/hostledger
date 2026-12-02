import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import type { AuthError, Session, SupabaseClient } from '@supabase/supabase-js';
import { Field } from '../components/Modal';
import { accountsConfig } from '../data/accounts';
import { createRemoteStore, deviceStore } from '../data/remoteStore';
import { currentStore, setStore } from '../data/storage';
import { supabaseWorkspaceApi } from '../data/supabaseWorkspace';

export interface Account {
  id: string;
  email: string;
  name: string;
  signOut: () => Promise<void>;
}

const AccountCtx = createContext<Account | null>(null);

/** The signed-in host, or null when accounts are off (the app then works from this browser). */
export function useAccount(): Account | null {
  return useContext(AccountCtx);
}

/** Loaded only when accounts are on, so the published app does not download supabase-js otherwise. */
let clientPromise: Promise<SupabaseClient> | null = null;
function getClient(url: string, key: string) {
  clientPromise ??= import('@supabase/supabase-js').then(({ createClient }) => createClient(url, key));
  return clientPromise;
}

/** Where the confirmation email sends people back to: this app's /app page. */
function appUrl() {
  return `${window.location.origin}${import.meta.env.BASE_URL}app`;
}

/** Messages never say whether an email has an account. */
export function authMessage(e: Pick<AuthError, 'code'> | null | undefined): string {
  switch (e?.code) {
    case 'invalid_credentials':
      return 'Email or password is incorrect.';
    case 'email_not_confirmed':
      return 'Confirm your email first: open the link we sent you. You can send it again below.';
    case 'weak_password':
      return 'Choose a stronger password: at least 8 characters, not a common one.';
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit':
      return 'Too many attempts. Wait a little while and try again.';
    case 'email_address_not_authorized':
      return 'HostLedger accounts are in testing, so we cannot send email to that address yet.';
    case 'signup_disabled':
      return 'New sign-ups are closed right now.';
    default:
      return 'Something went wrong. Check your connection and try again.';
  }
}

export function AuthGate({ children }: { children: ReactNode }) {
  if (accountsConfig.mode === 'local') return <>{children}</>;
  if (accountsConfig.mode === 'misconfigured') {
    return (
      <AuthFrame title="HostLedger can't start">
        <p role="alert">{accountsConfig.message}</p>
      </AuthFrame>
    );
  }
  return (
    <AccountsGate url={accountsConfig.url} supabaseKey={accountsConfig.key}>
      {children}
    </AccountsGate>
  );
}

function AccountsGate({ url, supabaseKey, children }: { url: string; supabaseKey: string; children: ReactNode }) {
  const [client, setClient] = useState<SupabaseClient | null>(null);
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [startError, setStartError] = useState(false);

  useEffect(() => {
    let off: (() => void) | undefined;
    let live = true;
    getClient(url, supabaseKey)
      .then(async (c) => {
        if (!live) return;
        setClient(c);
        const { data } = c.auth.onAuthStateChange((_event, s) => setSession(s));
        off = () => data.subscription.unsubscribe();
        const { data: got } = await c.auth.getSession();
        if (live) setSession(got.session);
      })
      .catch(() => live && setStartError(true));
    return () => {
      live = false;
      off?.();
    };
  }, [url, supabaseKey]);

  const userId = session?.user.id ?? null;
  const email = session?.user.email ?? '';
  const name = typeof session?.user.user_metadata?.name === 'string' ? (session.user.user_metadata.name as string) : '';

  // Point loadDb/saveDb at this account before the app below renders.
  useMemo(() => {
    setStore(client && userId ? createRemoteStore(supabaseWorkspaceApi(client, userId), deviceStore(userId)) : null);
  }, [client, userId]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (currentStore().hasUnsaved()) e.preventDefault();
    };
    const online = () =>
      void currentStore()
        .retry()
        .catch(() => undefined);
    window.addEventListener('beforeunload', warn);
    window.addEventListener('online', online);
    return () => {
      window.removeEventListener('beforeunload', warn);
      window.removeEventListener('online', online);
    };
  }, []);

  const signOut = useCallback(async () => {
    if (currentStore().hasUnsaved() && !window.confirm('Some changes are still saving. Sign out anyway and lose them?')) return;
    await client?.auth.signOut();
  }, [client]);

  const account = useMemo<Account | null>(() => (userId ? { id: userId, email, name, signOut } : null), [userId, email, name, signOut]);

  if (startError) {
    return (
      <AuthFrame title="HostLedger can't start">
        <p role="alert">The sign-in service could not be loaded. Check your connection and reload the page.</p>
      </AuthFrame>
    );
  }
  if (!client || session === undefined) {
    return (
      <AuthFrame title="Loading HostLedger">
        <p role="status">Checking your sign-in…</p>
      </AuthFrame>
    );
  }
  if (!account) return <SignIn client={client} />;
  return (
    <AccountCtx.Provider value={account}>
      {/* A different account gets a fresh app, so nothing from the previous one is shown. */}
      <Fragment key={account.id}>{children}</Fragment>
    </AccountCtx.Provider>
  );
}

function AuthFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="auth-page">
      <div className="card auth-card">
        <p className="auth-brand">HostLedger</p>
        <h1>{title}</h1>
        {children}
      </div>
    </main>
  );
}

type View = { kind: 'signIn' } | { kind: 'signUp' } | { kind: 'checkEmail'; email: string };

function SignIn({ client }: { client: SupabaseClient }) {
  const [view, setView] = useState<View>({ kind: 'signIn' });
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    document.title =
      view.kind === 'signUp' ? 'Create account · HostLedger' : view.kind === 'checkEmail' ? 'Check your email · HostLedger' : 'Sign in · HostLedger';
  }, [view.kind]);

  const go = (v: View) => {
    setView(v);
    setError(null);
    setNotice(null);
    setUnconfirmed(false);
  };

  const resend = async (email: string) => {
    setBusy(true);
    const { error: e } = await client.auth.resend({ type: 'signup', email, options: { emailRedirectTo: appUrl() } });
    setBusy(false);
    if (e) setError(authMessage(e));
    else setNotice('If that address has an unconfirmed account, we have sent the link again.');
  };

  if (view.kind === 'checkEmail') {
    return (
      <AuthFrame title="Check your email">
        <p>
          If <strong>{view.email}</strong> can be used for a new account, we have sent a link to it. Open the link to confirm your email, then sign in.
        </p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="form-ok" role="status">
            {notice}
          </p>
        )}
        <div className="form-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => void resend(view.email)}>
            Send the link again
          </button>
          <button type="button" className="btn btn-primary" onClick={() => go({ kind: 'signIn' })}>
            Back to sign in
          </button>
        </div>
      </AuthFrame>
    );
  }

  const signingUp = view.kind === 'signUp';
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    setUnconfirmed(false);
    const email = form.email.trim();
    if (signingUp) {
      const { error: err } = await client.auth.signUp({
        email,
        password: form.password,
        options: { data: { name: form.name.trim().slice(0, 200) }, emailRedirectTo: appUrl() },
      });
      setBusy(false);
      // Supabase answers the same way for a new or an existing email, and so do we.
      if (err) setError(authMessage(err));
      else go({ kind: 'checkEmail', email });
    } else {
      const { error: err } = await client.auth.signInWithPassword({ email, password: form.password });
      setBusy(false);
      if (err) {
        setError(authMessage(err));
        setUnconfirmed(err.code === 'email_not_confirmed');
      }
    }
  };

  return (
    <AuthFrame title={signingUp ? 'Create your account' : 'Sign in'}>
      <form onSubmit={(e) => void submit(e)}>
        {signingUp && (
          <Field label="Your name" htmlFor="auth-name">
            <input id="auth-name" autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
        )}
        <Field label="Email" htmlFor="auth-email">
          <input id="auth-email" type="email" required autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </Field>
        <Field label="Password" htmlFor="auth-password" hint={signingUp ? 'At least 8 characters.' : undefined}>
          <input
            id="auth-password"
            type="password"
            required
            minLength={signingUp ? 8 : undefined}
            autoComplete={signingUp ? 'new-password' : 'current-password'}
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
        </Field>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="form-ok" role="status">
            {notice}
          </p>
        )}
        <div className="form-actions">
          {unconfirmed && (
            <button type="button" className="btn" disabled={busy} onClick={() => void resend(form.email.trim())}>
              Send the link again
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Please wait…' : signingUp ? 'Create account' : 'Sign in'}
          </button>
        </div>
      </form>
      <p className="auth-switch">
        {signingUp ? 'Already have an account?' : 'New to HostLedger?'}{' '}
        <button type="button" className="btn-link" onClick={() => go({ kind: signingUp ? 'signIn' : 'signUp' })}>
          {signingUp ? 'Sign in' : 'Create an account'}
        </button>
      </p>
    </AuthFrame>
  );
}
