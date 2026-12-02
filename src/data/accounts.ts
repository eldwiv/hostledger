/**
 * Feature flag for host accounts (Phase 0). Off unless the build sets VITE_ACCOUNTS_ENABLED=true,
 * so the published app keeps working from this browser's storage until accounts are switched on.
 *
 * The browser only ever gets the Supabase URL and the publishable key (sb_publishable_..., or the
 * legacy anon key). Both are designed to be public; Row Level Security protects the data. The secret
 * key (sb_secret_..., or the legacy service_role key) must never be in this app or this repository.
 */
export type AccountsConfig = { mode: 'local' } | { mode: 'accounts'; url: string; key: string } | { mode: 'misconfigured'; message: string };

type Env = Record<string, string | boolean | undefined>;

function isSecretKey(key: string): boolean {
  if (key.startsWith('sb_secret_')) return true;
  // Legacy keys are JWTs; the service_role one says so in its payload.
  const part = key.split('.')[1];
  if (!part) return false;
  try {
    const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as { role?: unknown };
    return json.role === 'service_role';
  } catch {
    return false;
  }
}

export function readAccountsConfig(env: Env = import.meta.env): AccountsConfig {
  if (env.VITE_ACCOUNTS_ENABLED !== 'true') return { mode: 'local' };
  const url = String(env.VITE_SUPABASE_URL ?? '').trim();
  const key = String(env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').trim();
  if (!url || !key) return { mode: 'misconfigured', message: 'Accounts are switched on, but the Supabase URL or publishable key is missing from the build.' };
  if (isSecretKey(key))
    return { mode: 'misconfigured', message: 'The build was given a secret Supabase key. Use the publishable key, and rotate the secret key now.' };
  return { mode: 'accounts', url, key };
}

export const accountsConfig: AccountsConfig = readAccountsConfig();
export const accountsEnabled = accountsConfig.mode !== 'local';
