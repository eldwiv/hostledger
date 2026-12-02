# Host accounts (Phase 0)

Shared accounts and data for HostLedger, so the separate admin site can count and list hosts later.
Built behind a feature flag: with the flag off, the app behaves exactly as before (data in this browser only).

Decisions used: **D1 = Supabase**, **D2 = an account counts as registered only once its email is verified.**

## What it adds

| Piece | Where |
| --- | --- |
| Tables `customer_accounts`, `workspaces`, `admin_users`, `audit_log`, triggers, Row Level Security | `supabase/migrations/20261202000000_phase0_accounts.sql` |
| Database tests (one account + one workspace per sign-up, the registered-host count, RLS, append-only audit log, passphrase backstop) | `supabase/tests/`, run with `npm run test:db` |
| Feature flag and key checks | `src/data/accounts.ts` |
| Sign in, create account, check-your-email, sign out | `src/auth/AuthGate.tsx`, account menu |
| Saving to the account (one save at a time, conflict check against `updated_at`) | `src/data/remoteStore.ts`, `src/data/supabaseWorkspace.ts` |
| Settings → Import my data | `src/pages/ImportPanel.tsx`, `src/data/importData.ts` |

The schema lives here, in `hostledger/supabase/migrations/`, and only here. The admin project never runs migrations.

## Keys: what goes where

| Key | Where it may live |
| --- | --- |
| Project URL | Repository **variable** `SUPABASE_URL`, local `.env.local` |
| Publishable key (`sb_publishable_...`) | Repository **variable** `SUPABASE_PUBLISHABLE_KEY`, local `.env.local`. Public by design: it ships in the app and Row Level Security protects the data. |
| Secret key (`sb_secret_...` / legacy `service_role`) | **Never in this repository, its workflows, or the app.** Only the admin site's server side (private repo) and the Supabase dashboard. The app refuses to start if given one. |

`.env` and `.env.*` are git-ignored; `.env.example` has names only.

## Set up a staging project (do this first)

1. Create a Supabase project for **staging**. Production gets its own project later; tests never touch real hosts.
2. Run the migration: paste `supabase/migrations/20261202000000_phase0_accounts.sql` into the SQL editor and run it
   (or `supabase db push` with the Supabase CLI).
3. Authentication → Sign In / Providers → Email: keep **Confirm email** on (D2). Set the minimum password length to 8.
4. Authentication → URL Configuration: Site URL `http://localhost:5173/app`; add redirect URLs
   `http://localhost:5173/app` and, when you go live, `https://eldwiv.github.io/hostledger/app`.
5. Locally: copy `.env.example` to `.env.local`, fill in the staging URL and publishable key, set `VITE_ACCOUNTS_ENABLED=true`, `npm run dev`.

**Testing email:** the built-in Supabase email only delivers to members of your Supabase organization, and only a
couple of messages per hour. Sign up with your own address (or invite testers to the Supabase organization).
Other addresses get "HostLedger accounts are in testing".

## Switching it on for the published site

Repository → Settings → Secrets and variables → Actions → **Variables**: set `SUPABASE_URL`,
`SUPABASE_PUBLISHABLE_KEY` (production project) and `ACCOUNTS_ENABLED=true`, then re-run the deploy workflow.
Unset `ACCOUNTS_ENABLED` (or set it to anything else) to switch back. Data saved to accounts stays in Supabase.

## Launch blockers (not done, needed before real hosts sign up)

1. **Custom SMTP and a sending domain.** The default Supabase email cannot reach the public. Needs a domain (D3)
   with SPF/DKIM and an SMTP provider set in Authentication → SMTP Settings. After that, raise the email rate limit
   (custom SMTP starts at about 30 per hour).
2. **Password reset.** Not built: it was not in the Phase 0 list. Without it, a host who forgets their password is stuck.
3. **Production Supabase project**, separate from staging, with the migration applied.
4. **Calendar sync is single-workspace.** The nightly feed (`ICAL_FEEDS`, `SYNC_PASSPHRASE`) is one encrypted file for
   the repository owner. Other hosts can sign in but cannot use it. Unchanged by this work.

## Assumptions (check these)

- One account owns one workspace (A2).
- Admin logins are created server-side with `app_metadata.hostledger_role = "admin"`; they get no `customer_accounts`
  row, so they are never counted or shown as hosts. Hosts cannot set `app_metadata`.
- Removing a login in Supabase Auth sets `customer_accounts.deleted_at` and deletes that host's workspace. The
  deletion-with-approval flow is out of scope.
- `status` (suspended, pending deletion) is stored but not enforced: suspension is out of scope.
- The sync passphrase is kept per device in `localStorage` (`hostledger:device:<account id>`), as it was before.
  A host signing in on a new device enters it again.
- Two tabs or devices editing at once: the second save is refused and the host is asked to reload, instead of one
  silently overwriting the other.
- Known small issue: with accounts on, the theme is applied after the workspace loads, so a dark-theme host may see a
  brief light flash on page load.

## Registered-host count (for the admin site)

With D2, the admin site's FR-2 query is:

```sql
select count(*) from customer_accounts where deleted_at is null and email_verified = true;
```

`supabase/tests/phase0_test.sql` seeds the acceptance data (5 verified, 1 suspended, 1 unverified, 1 deleted, 2 admins)
and checks the result is 6 with 1 suspended.
