-- Customer accounts: every row belongs to one account, and an account is one
-- RingLogix domain.
--
-- Two steps, so nothing breaks in between:
--   1. Run THIS file in the Supabase SQL editor, then deploy the code that
--      ships with it. Safe to re-run, and safe with the old code still
--      live: Atlantis keeps working exactly as before.
--   2. Once the new code is live, run migration-accounts-finish.sql, which
--      removes the switch-over fallbacks. Only then invite customers.
--
-- What it does:
--   * accounts: one per customer, Atlantis itself is the "home" account
--     (domain 277215). Every existing row is backfilled to it, so Atlantis
--     keeps everything it has.
--   * account_id on every table the portal keeps per customer, defaulting
--     to the caller's account so browser inserts land in the right place.
--   * erp_current_account(): the caller's account, or the account an
--     Atlantis administrator is viewing (staff_view_as). The API decides the
--     same way (lib/tenancy.ts), so the database and the app always agree.
--   * One RESTRICTIVE policy per table: you only ever see your account's
--     rows. Postgres ANDs it with the existing policies, so nothing anyone
--     could do before is widened. Realtime follows RLS, so live channels
--     stop carrying other accounts' rows too.
--   * Keys that would collide between customers (extension "100" exists on
--     every phone system) become per account.
--
-- The service key (API routes, the timer) bypasses RLS; the code passes
-- account_id explicitly there. After step 2 a service insert without it
-- fails on NOT NULL rather than landing in the wrong account, on purpose.

-- ════════════════════════════════════════════════════════════════════════
--  Accounts
-- ════════════════════════════════════════════════════════════════════════

create table if not exists public.accounts (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  domain      text not null unique,
  status      text not null default 'active' check (status in ('active', 'suspended')),
  is_home     boolean not null default false,
  created_at  timestamptz not null default now(),
  created_by  text
);
-- Exactly one home account.
create unique index if not exists accounts_one_home on public.accounts (is_home) where is_home;
alter table public.accounts enable row level security;

insert into public.accounts (name, domain, is_home)
select 'Atlantis Utility', '277215', true
where not exists (select 1 from public.accounts where is_home);

-- Which customer an Atlantis administrator is looking at. Written only by
-- the staff-only API (service key); no browser policy at all.
create table if not exists public.staff_view_as (
  email       text primary key,
  account_id  uuid not null references public.accounts (id) on delete cascade,
  updated_at  timestamptz not null default now()
);
alter table public.staff_view_as enable row level security;

-- ════════════════════════════════════════════════════════════════════════
--  Who is calling
-- ════════════════════════════════════════════════════════════════════════
-- Identity is the sign-in email, never user_profiles.employee_id: that
-- column is writable by its owner, so trusting it let anyone point their
-- profile at somebody else's employee record.

create or replace function public.erp_caller_email() returns text
language sql stable security definer set search_path = public, auth
as $$
  select lower(u.email) from auth.users u where u.id = auth.uid();
$$;

create or replace function public.erp_home_account() returns uuid
language sql stable security definer set search_path = public
as $$
  select id from public.accounts where is_home limit 1;
$$;

-- employees.account_id is added below; this function is created after it.

-- ════════════════════════════════════════════════════════════════════════
--  employees: the people of every account
-- ════════════════════════════════════════════════════════════════════════

alter table public.employees add column if not exists account_id uuid references public.accounts (id) on delete cascade;
update public.employees set account_id = public.erp_home_account() where account_id is null;
alter table public.employees alter column account_id set not null;
create index if not exists employees_account_idx on public.employees (account_id);
-- One person, one account: every lookup in the app is by email.
create unique index if not exists employees_email_unique on public.employees (lower(email));

create or replace function public.erp_current_account() returns uuid
language sql stable security definer set search_path = public, auth
as $$
  with me as (
    select e.account_id,
           (e.data->>'accessRole') = 'Administrator' as admin
      from public.employees e
     where lower(e.email) = public.erp_caller_email()
     limit 1
  )
  select coalesce(
    -- An Atlantis administrator viewing a customer.
    (select v.account_id
       from me
       join public.accounts home on home.id = me.account_id and home.is_home
       join public.staff_view_as v on v.email = public.erp_caller_email()
      where me.admin),
    (select account_id from me)
  );
$$;

revoke execute on function public.erp_current_account() from public, anon;
grant execute on function public.erp_current_account() to authenticated, service_role;

-- While the old code is still deployed, a write that names no account
-- (the service key, which has no caller) is Atlantis's - the old code is
-- Atlantis-only. migration-accounts-finish.sql removes that fallback once
-- the new code, which always names the account, is live.
create or replace function public.erp_default_account() returns uuid
language sql stable security definer set search_path = public, auth
as $$
  select coalesce(public.erp_current_account(), public.erp_home_account());
$$;
revoke execute on function public.erp_default_account() from public, anon;
grant execute on function public.erp_default_account() to authenticated, service_role;

alter table public.employees alter column account_id set default public.erp_default_account();

-- Same identity rule for the helpers the task policies use.
create or replace function public.erp_actor_employee_id() returns text
language sql stable security definer set search_path = public, auth
as $$
  select e.id from public.employees e where lower(e.email) = public.erp_caller_email() limit 1;
$$;

-- "Staff" now means a person on the home account. It still guards the
-- tables left over from the ERP (projects, tickets, vault, settings).
create or replace function public.erp_is_staff() returns boolean
language sql stable security definer set search_path = public, auth
as $$
  select exists (
    select 1 from public.employees e
      join public.accounts a on a.id = e.account_id and a.is_home
     where lower(e.email) = public.erp_caller_email()
  );
$$;

-- The access-field guard also keeps an employee in their account and
-- protects page options; administrators change those through the API.
create or replace function public.employees_guard_access_fields() returns trigger
language plpgsql security definer set search_path = public, auth
as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if new.account_id is distinct from old.account_id then
    raise exception 'An employee can''t be moved to another account';
  end if;
  if lower(coalesce(new.email, '')) <> lower(coalesce(old.email, '')) and not (select public.erp_is_admin()) then
    raise exception 'Only an administrator can change an email address';
  end if;
  if (select public.erp_is_admin()) then
    return new;
  end if;
  if coalesce(new.data->>'accessRole', '') <> coalesce(old.data->>'accessRole', '') then
    raise exception 'Only an administrator can change an access role';
  end if;
  if coalesce(new.data->'access', '[]'::jsonb) <> coalesce(old.data->'access', '[]'::jsonb) then
    raise exception 'Only an administrator can change page access';
  end if;
  if coalesce(new.data->'pageOptions', '[]'::jsonb) <> coalesce(old.data->'pageOptions', '[]'::jsonb) then
    raise exception 'Only an administrator can change permissions';
  end if;
  return new;
end;
$$;

-- ════════════════════════════════════════════════════════════════════════
--  account_id on every per-customer table
-- ════════════════════════════════════════════════════════════════════════

create table if not exists public.contact_notes (
  contact_key  text not null,
  notes        text not null default '',
  updated_by   text,
  updated_at   timestamptz not null default now()
);
alter table public.contact_notes enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array[
    'user_profiles', 'tasks', 'notes', 'message_threads', 'message_senders',
    'conversation_access', 'phone_extensions', 'contact_notes', 'call_summaries',
    'workflows', 'workflow_runs', 'integrations', 'external_contacts',
    'integration_events', 'google_contact_links', 'google_contacts'
  ]
  loop
    if to_regclass('public.' || t) is null then
      raise notice 'skipping %, it does not exist', t;
      continue;
    end if;
    execute format('alter table public.%I add column if not exists account_id uuid references public.accounts (id) on delete cascade', t);
    execute format('update public.%I set account_id = public.erp_home_account() where account_id is null', t);
    execute format('alter table public.%I alter column account_id set not null', t);
    execute format('alter table public.%I alter column account_id set default public.erp_default_account()', t);
    execute format('create index if not exists %I on public.%I (account_id)', t || '_account_idx', t);
  end loop;
end $$;

-- user_profiles: a login that isn't an employee yet (first sign-in) has no
-- account; its row is still its own.
alter table public.user_profiles alter column account_id drop not null;

-- ── Keys that collide between customers ─────────────────────────────────
-- Per-account unique keys, ADDED next to the old single-column ones, which
-- stay until migration-accounts-finish.sql: the code running at the moment
-- this is applied still upserts on them. No customer can sign in before
-- that second step, so nothing can collide in between.

do $$
begin
  create unique index if not exists phone_extensions_account_extension on public.phone_extensions (account_id, extension);
  create unique index if not exists contact_notes_account_key on public.contact_notes (account_id, contact_key);
  create unique index if not exists conversation_access_account_session on public.conversation_access (account_id, session_id);
  create unique index if not exists message_threads_account_session on public.message_threads (account_id, session_id);
  create unique index if not exists message_senders_account_message on public.message_senders (account_id, message_id);
  if to_regclass('public.call_summaries') is not null then
    create unique index if not exists call_summaries_account_cdr on public.call_summaries (account_id, cdr_id);
  end if;
  if to_regclass('public.google_contact_links') is not null then
    create unique index if not exists google_contact_links_account_extension on public.google_contact_links (account_id, extension) where extension is not null;
  end if;
end $$;

-- ════════════════════════════════════════════════════════════════════════
--  Policies: your account's rows, nothing else
-- ════════════════════════════════════════════════════════════════════════

do $$
declare
  t text;
begin
  foreach t in array array[
    'tasks', 'notes', 'message_threads', 'message_senders',
    'conversation_access', 'phone_extensions', 'contact_notes', 'call_summaries',
    'workflows', 'workflow_runs', 'integrations', 'external_contacts',
    'integration_events', 'google_contact_links', 'google_contacts'
  ]
  loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;
    execute format('alter table public.%I enable row level security', t);
    -- "staff only" (migration-staff-only.sql) is replaced: customers use
    -- these tables too, for their own account.
    execute format('drop policy if exists "staff only" on public.%I', t);
    execute format('drop policy if exists "same account" on public.%I', t);
    execute format(
      'create policy "same account" on public.%I as restrictive for all to authenticated '
      || 'using (account_id = (select public.erp_current_account())) '
      || 'with check (account_id = (select public.erp_current_account()))', t);
  end loop;
end $$;

-- employees: your account's people, and always your own row (an Atlantis
-- administrator viewing a customer still needs to read their own record).
drop policy if exists "staff only" on public.employees;
drop policy if exists "same account" on public.employees;
create policy "same account" on public.employees
  as restrictive for all to authenticated
  using (account_id = (select public.erp_current_account()) or lower(email) = (select public.erp_caller_email()))
  with check (account_id = (select public.erp_current_account()) or lower(email) = (select public.erp_caller_email()));

-- user_profiles: your account's, and always your own.
drop policy if exists "staff or own row" on public.user_profiles;
drop policy if exists "same account" on public.user_profiles;
create policy "same account" on public.user_profiles
  as restrictive for all to authenticated
  using (uid = auth.uid() or account_id = (select public.erp_current_account()))
  with check (uid = auth.uid() or account_id = (select public.erp_current_account()));

-- Nothing in the browser reads accounts or staff_view_as: the server hands
-- out what a person may know (/api/me). No policies means no browser access.

-- ── Check ────────────────────────────────────────────────────────────────
-- Every row should now belong to the home account:
--   select 'employees' t, count(*) filter (where account_id is null) missing from employees
--   union all select 'tasks', count(*) filter (where account_id is null) from tasks;
