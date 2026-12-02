import { describe, expect, it } from 'vitest';
import { readAccountsConfig } from './accounts';

const jwt = (payload: object) => `x.${btoa(JSON.stringify(payload)).replace(/=+$/, '')}.y`;

describe('readAccountsConfig', () => {
  it('is off unless the flag is exactly "true"', () => {
    expect(readAccountsConfig({})).toEqual({ mode: 'local' });
    expect(readAccountsConfig({ VITE_ACCOUNTS_ENABLED: '1', VITE_SUPABASE_URL: 'u', VITE_SUPABASE_PUBLISHABLE_KEY: 'k' })).toEqual({ mode: 'local' });
  });
  it('needs both the URL and the publishable key', () => {
    expect(readAccountsConfig({ VITE_ACCOUNTS_ENABLED: 'true', VITE_SUPABASE_URL: 'https://x.supabase.co' }).mode).toBe('misconfigured');
  });
  it('refuses secret keys, new and legacy', () => {
    const base = { VITE_ACCOUNTS_ENABLED: 'true', VITE_SUPABASE_URL: 'https://x.supabase.co' };
    expect(readAccountsConfig({ ...base, VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_abc' }).mode).toBe('misconfigured');
    expect(readAccountsConfig({ ...base, VITE_SUPABASE_PUBLISHABLE_KEY: jwt({ role: 'service_role' }) }).mode).toBe('misconfigured');
  });
  it('accepts a publishable or legacy anon key', () => {
    const base = { VITE_ACCOUNTS_ENABLED: 'true', VITE_SUPABASE_URL: 'https://x.supabase.co' };
    expect(readAccountsConfig({ ...base, VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_abc' })).toEqual({
      mode: 'accounts',
      url: base.VITE_SUPABASE_URL,
      key: 'sb_publishable_abc',
    });
    expect(readAccountsConfig({ ...base, VITE_SUPABASE_PUBLISHABLE_KEY: jwt({ role: 'anon' }) }).mode).toBe('accounts');
  });
});
