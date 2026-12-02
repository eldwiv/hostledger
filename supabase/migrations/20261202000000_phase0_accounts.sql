-- Phase 0: host accounts, one workspace per account, admin users and an append-only audit log.
-- Target: Supabase (Postgres 15+), Decision D1. This file is the single home for the schema.
-- The admin project (hostledger-admin) never runs migrations; it only calls the Admin API.
--
-- Contains no keys or secrets. Safe for this public repository.
--
-- Assumptions (also listed in docs/accounts.md):
--   * customer_accounts.id and admin_users.id are the auth.users.id of that login.
--   * Admin logins are created server-side with app_metadata.hostledger_role = 'admin'. app_metadata is
--     writable only with the secret key, so a host cannot set it. Those logins get no customer row and
--     are never counted as hosts.
--   * One account owns one workspace (A2). The workspace keeps today's hostledger:v1 document as-is.
--   * Removing a login in Supabase Auth marks the account deleted (deleted_at) and deletes its workspace.
--     The deletion-with-approval flow (planning doc Phase 2) is out of scope.
--   * Account status (suspended, pending_deletion) is stored but not enforced yet: suspension is out of scope.

create schema if not exists private;
revoke all on schema private from public;

-- Tables -----------------------------------------------------------------------------------------

create table public.customer_accounts (
  -- No foreign key to auth.users, so the row (and its deleted_at) survives when the login is removed.
  id uuid primary key,
  email text not null,
  name text not null default '',
  email_verified boolean not null default false,
  status text not null default 'active' check (status in ('active', 'suspended', 'pending_deletion')),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  last_sign_in_at timestamptz
);

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null unique references public.customer_accounts (id) on delete cascade,
  -- Today's hostledger:v1 document. Null until the app first saves.
  data jsonb check (data is null or jsonb_typeof(data) = 'object'),
  updated_at timestamptz not null default clock_timestamp(),
  -- The calendar-sync passphrase must never reach the server. The app strips it; this is the backstop.
  constraint workspaces_no_sync_passphrase check (coalesce(data #>> '{settings,syncPassphrase}', '') = '')
);

create table public.admin_users (
  id uuid primary key,
  email text not null unique,
  role text not null check (role in ('support_viewer', 'support_agent', 'owner')),
  mfa_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  disabled_at timestamptz
);

create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  -- Null for a failed sign-in whose email matches no admin.
  admin_id uuid references public.admin_users (id),
  action text not null,
  target_account_id uuid references public.customer_accounts (id),
  reason text,
  ip inet,
  result text not null
);

create index audit_log_at_idx on public.audit_log (at desc);
create index audit_log_target_idx on public.audit_log (target_account_id);
create index customer_accounts_created_idx on public.customer_accounts (created_at desc);

-- Sign-up, verification, sign-in and removal, kept in step with Supabase Auth ---------------------

create function private.on_auth_user_created() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(new.raw_app_meta_data ->> 'hostledger_role', '') = 'admin' then
    return new;
  end if;
  insert into public.customer_accounts (id, email, name, email_verified, created_at, last_sign_in_at)
  values (
    new.id,
    coalesce(new.email, ''),
    left(coalesce(new.raw_user_meta_data ->> 'name', ''), 200),
    new.email_confirmed_at is not null,
    coalesce(new.created_at, now()),
    new.last_sign_in_at
  );
  insert into public.workspaces (account_id) values (new.id);
  return new;
end;
$$;

create function private.on_auth_user_updated() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.customer_accounts
     set email = coalesce(new.email, email),
         email_verified = new.email_confirmed_at is not null,
         last_sign_in_at = new.last_sign_in_at
   where id = new.id;
  return new;
end;
$$;

create function private.on_auth_user_deleted() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.customer_accounts set deleted_at = coalesce(deleted_at, now()) where id = old.id;
  delete from public.workspaces where account_id = old.id;
  return old;
end;
$$;

create trigger hostledger_on_auth_user_created after insert on auth.users
  for each row execute function private.on_auth_user_created();
create trigger hostledger_on_auth_user_updated after update on auth.users
  for each row execute function private.on_auth_user_updated();
create trigger hostledger_on_auth_user_deleted after delete on auth.users
  for each row execute function private.on_auth_user_deleted();

-- Optimistic concurrency: the app saves only if updated_at still matches what it loaded.
create function private.touch_workspace() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at = clock_timestamp();
  return new;
end;
$$;

create trigger workspaces_touch before update on public.workspaces
  for each row execute function private.touch_workspace();

-- Audit log is append-only for every role, the table owner and the secret key included.
create function private.audit_log_append_only() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'audit_log is append-only';
end;
$$;

create trigger audit_log_no_update_delete before update or delete on public.audit_log
  for each row execute function private.audit_log_append_only();
create trigger audit_log_no_truncate before truncate on public.audit_log
  for each statement execute function private.audit_log_append_only();

revoke all on all functions in schema private from public;

-- Row Level Security -----------------------------------------------------------------------------
-- Start from nothing, then grant the customer app only what it needs.

alter table public.customer_accounts enable row level security;
alter table public.workspaces enable row level security;
alter table public.admin_users enable row level security;
alter table public.audit_log enable row level security;

revoke all on public.customer_accounts, public.workspaces, public.admin_users, public.audit_log from anon, authenticated;

-- A host can read their own account row (not change it).
grant select on public.customer_accounts to authenticated;
create policy "hosts read own account" on public.customer_accounts
  for select to authenticated
  using (id = (select auth.uid()) and deleted_at is null);

-- A host can read and replace their own workspace document. No insert or delete: triggers own those.
grant select (id, account_id, data, updated_at), update (data) on public.workspaces to authenticated;
create policy "hosts read own workspace" on public.workspaces
  for select to authenticated
  using (account_id = (select auth.uid()));
create policy "hosts update own workspace" on public.workspaces
  for update to authenticated
  using (account_id = (select auth.uid()))
  with check (account_id = (select auth.uid()));

-- admin_users and audit_log: no grants and no policies for anon or authenticated.
-- Only the Admin API (server-side) reaches them.
