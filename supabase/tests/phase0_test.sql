-- Run with: npm run test:db (needs a local Postgres 15+; see docs/accounts.md).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- Seed from the admin acceptance test: 5 verified active, 1 verified suspended, 1 unverified,
-- 1 deleted, 2 admins. Everyone signs up unverified first, like the real flow.
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000001', 'h1@example.test', '{"name":"Host One"}'),
  ('00000000-0000-0000-0000-000000000002', 'h2@example.test', '{}'),
  ('00000000-0000-0000-0000-000000000003', 'h3@example.test', '{}'),
  ('00000000-0000-0000-0000-000000000004', 'h4@example.test', '{}'),
  ('00000000-0000-0000-0000-000000000005', 'h5@example.test', '{}'),
  ('00000000-0000-0000-0000-000000000006', 'suspended@example.test', '{}'),
  ('00000000-0000-0000-0000-000000000007', 'unverified@example.test', '{}'),
  ('00000000-0000-0000-0000-000000000008', 'deleted@example.test', '{}');
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin1@example.test', now(), '{"hostledger_role":"admin"}'),
  ('00000000-0000-0000-0000-0000000000a2', 'admin2@example.test', now(), '{"hostledger_role":"admin"}');
insert into public.admin_users (id, email, role) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin1@example.test', 'owner'),
  ('00000000-0000-0000-0000-0000000000a2', 'admin2@example.test', 'support_viewer');

do $$ begin
  assert (select count(*) from public.customer_accounts) = 8, 'one account per host sign-up, none for admins';
  assert (select count(*) from public.workspaces) = 8, 'one workspace per host sign-up';
  assert (select count(*) from public.customer_accounts where email_verified) = 0, 'new sign-ups start unverified';
  assert (select name from public.customer_accounts where email = 'h1@example.test') = 'Host One', 'name copied from sign-up';
end $$;

-- Verification, a sign-in, suspension and removal.
update auth.users set email_confirmed_at = now() where email <> 'unverified@example.test';
update auth.users set last_sign_in_at = now() where email = 'h1@example.test';
update public.customer_accounts set status = 'suspended' where email = 'suspended@example.test';
delete from auth.users where email = 'deleted@example.test';

do $$
declare total int; suspended int;
begin
  -- The FR-2 query with D2 = verified email required.
  select count(*) into total from public.customer_accounts where deleted_at is null and email_verified = true;
  select count(*) into suspended from public.customer_accounts where deleted_at is null and email_verified = true and status = 'suspended';
  assert total = 6, format('registered hosts should be 6, got %s', total);
  assert suspended = 1, format('suspended should be 1, got %s', suspended);
  assert (select last_sign_in_at is not null from public.customer_accounts where email = 'h1@example.test'), 'sign-in time synced';
  assert (select deleted_at is not null from public.customer_accounts where email = 'deleted@example.test'), 'removal marks deleted_at';
  assert not exists (select 1 from public.workspaces where account_id = '00000000-0000-0000-0000-000000000008'), 'removal deletes the workspace';
end $$;

-- Passphrase backstop: the server refuses a workspace that carries one.
do $$ begin
  begin
    update public.workspaces set data = '{"settings":{"syncPassphrase":"correct horse battery staple"}}'
     where account_id = '00000000-0000-0000-0000-000000000001';
    raise exception 'passphrase was accepted';
  exception when check_violation then null;
  end;
end $$;

-- Audit log: append-only, even for the table owner.
insert into public.audit_log (admin_id, action, result) values ('00000000-0000-0000-0000-0000000000a1', 'sign_in', 'success');
do $$ begin
  begin update public.audit_log set result = 'x'; raise exception 'audit update allowed';
  exception when raise_exception then if sqlerrm <> 'audit_log is append-only' then raise; end if; end;
  begin delete from public.audit_log; raise exception 'audit delete allowed';
  exception when raise_exception then if sqlerrm <> 'audit_log is append-only' then raise; end if; end;
  begin truncate public.audit_log; raise exception 'audit truncate allowed';
  exception when raise_exception then if sqlerrm <> 'audit_log is append-only' then raise; end if; end;
end $$;

-- Row Level Security, as host 1.
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', false) \g /dev/null
do $$
declare before_ts timestamptz; after_ts timestamptz; n int;
begin
  assert (select count(*) from public.workspaces) = 1, 'host sees only their own workspace';
  assert (select count(*) from public.customer_accounts) = 1, 'host sees only their own account';

  select updated_at into before_ts from public.workspaces;
  update public.workspaces set data = '{"version":1,"settings":{"syncPassphrase":""}}' where updated_at = before_ts;
  get diagnostics n = row_count;
  assert n = 1, 'host can save own workspace when updated_at matches';
  select updated_at into after_ts from public.workspaces;
  assert after_ts > before_ts, 'save moves updated_at forward';
  update public.workspaces set data = '{"version":1}' where updated_at = before_ts;
  get diagnostics n = row_count;
  assert n = 0, 'stale updated_at saves nothing (conflict)';

  update public.workspaces set data = '{"hacked":true}' where account_id = '00000000-0000-0000-0000-000000000002';
  get diagnostics n = row_count;
  assert n = 0, 'host cannot change another workspace';

  begin update public.workspaces set account_id = '00000000-0000-0000-0000-000000000002'; raise exception 'account_id change allowed';
  exception when insufficient_privilege then null; end;
  begin update public.customer_accounts set email_verified = true, status = 'active'; raise exception 'account edit allowed';
  exception when insufficient_privilege then null; end;
  begin insert into public.workspaces (account_id) values ('00000000-0000-0000-0000-000000000001'); raise exception 'insert allowed';
  exception when insufficient_privilege then null; end;
  begin delete from public.workspaces; raise exception 'delete allowed';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.admin_users; raise exception 'admin_users readable';
  exception when insufficient_privilege then null; end;
  begin insert into public.admin_users (id, email, role) values ('00000000-0000-0000-0000-000000000001', 'h1@example.test', 'owner'); raise exception 'self-promotion allowed';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.audit_log; raise exception 'audit_log readable';
  exception when insufficient_privilege then null; end;
end $$;

-- An admin login has no workspace in the customer app.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', false) \g /dev/null
do $$ begin
  assert (select count(*) from public.workspaces) = 0, 'admin login has no host workspace';
end $$;

-- Signed out (anon key, no session).
reset role;
set role anon;
select set_config('request.jwt.claims', '', false) \g /dev/null
do $$ begin
  begin perform 1 from public.workspaces; raise exception 'anon can read workspaces';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.customer_accounts; raise exception 'anon can read accounts';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

\echo 'phase0_test.sql: all checks passed'
