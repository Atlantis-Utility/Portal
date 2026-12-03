-- Phone system change log: every change Atlantis staff make to a
-- customer's RingLogix setup from the portal's Phone system area
-- (lib/pbx/changes.ts), with what it was before and after. Safe to re-run.
--
-- Server-only (no policies: nothing but the service role reads or writes
-- it), like call_tasks.

create table if not exists public.pbx_changes (
  id          bigserial primary key,
  account_id  uuid not null references public.accounts(id) on delete cascade,
  by_email    text not null,
  resource    text not null,
  key         text not null,
  action      text not null,
  summary     text not null default '',
  before      jsonb,
  after       jsonb,
  ok          boolean not null default true,
  error       text,
  created_at  timestamptz not null default now()
);
create index if not exists pbx_changes_account_time on public.pbx_changes (account_id, created_at desc);
alter table public.pbx_changes enable row level security;
