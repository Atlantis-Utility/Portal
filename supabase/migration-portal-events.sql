-- Portal notifications: what happened in the portal itself, per account.
--
-- Users added, removed or signing in for the first time, access and
-- passwords changed, accounts suspended or resumed, tags and integrations
-- changed. Network and phone-system events are deliberately not here (the
-- phone system has its own change log, pbx_changes).
--
-- Written by the server (service key) from the API routes that make each
-- change, plus one trigger for the one change the browser writes itself
-- (adding a user). Read only through /api/notifications, which decides who
-- sees which account: a customer's Administrator sees their own account,
-- Atlantis staff see every account. No browser policy at all.
--
-- Run once in the Supabase SQL editor. Safe to run again.

create table if not exists public.portal_events (
  id           uuid primary key default gen_random_uuid(),
  account_id   uuid not null references public.accounts (id) on delete cascade,
  at           timestamptz not null default now(),
  -- e.g. user.added, access.changed, account.suspended (lib/portal-events.ts)
  kind         text not null,
  -- users | access | accounts | settings
  category     text not null,
  title        text not null,
  detail       text,
  actor_email  text,
  actor_name   text,
  -- Where the notification opens, e.g. /employees/emp-123
  href         text,
  meta         jsonb not null default '{}'::jsonb
);

create index if not exists portal_events_account_at on public.portal_events (account_id, at desc);
create index if not exists portal_events_at on public.portal_events (at desc);
create index if not exists portal_events_category_at on public.portal_events (category, at desc);

alter table public.portal_events enable row level security;
-- No policies: the browser can neither read nor write this table.

-- A user added from the browser (Users > Add user writes the row directly).
-- Server-side writes (service key) record their own event, so only a
-- signed-in browser's insert is noted here.
create or replace function public.portal_events_employee_added() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  who_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  who_name  text;
begin
  if coalesce(auth.role(), '') <> 'authenticated' or new.account_id is null then
    return new;
  end if;
  select e.name into who_name from public.employees e
    where e.account_id = new.account_id and lower(e.email) = who_email limit 1;
  insert into public.portal_events (account_id, kind, category, title, detail, actor_email, actor_name, href, meta)
  values (
    new.account_id, 'user.added', 'users',
    coalesce(nullif(new.name, ''), 'A new user') || ' was added',
    nullif(concat_ws(' · ', nullif(new.data ->> 'role', ''), nullif(new.email, '')), ''),
    nullif(who_email, ''), who_name,
    '/employees/' || new.id,
    jsonb_build_object('employeeId', new.id, 'email', new.email)
  );
  return new;
exception when others then
  -- A notification must never stop the user being added.
  return new;
end $$;

drop trigger if exists portal_events_employee_added on public.employees;
create trigger portal_events_employee_added
  after insert on public.employees
  for each row execute function public.portal_events_employee_added();
