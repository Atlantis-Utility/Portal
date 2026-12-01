-- Call -> task: Claude reads each answered call's transcript and, when the
-- call left something to do, files a task for whoever took it
-- (lib/call-tasks.ts, run by the every-minute cron). Safe to re-run.
--
-- Switched on per account. This turns it on for Atlantis's own account
-- only; customers get it later from the Accounts page. Only calls that
-- start after it's switched on are read, so turning it on doesn't file a
-- backlog of tasks for last week's calls.

alter table public.accounts add column if not exists ai_call_tasks boolean not null default false;
alter table public.accounts add column if not exists ai_call_tasks_since timestamptz;

update public.accounts
   set ai_call_tasks = true,
       ai_call_tasks_since = coalesce(ai_call_tasks_since, now())
 where is_home;

-- One row per call looked at, so each call is read once: what Claude
-- decided, and the task it made. Server-only (no policies: nothing but the
-- service role reads or writes it).
create table if not exists public.call_tasks (
  account_id  uuid not null references public.accounts(id) on delete cascade,
  cdr_id      text not null,
  status      text not null check (status in ('created', 'none', 'skipped', 'error')),
  task_id     text,
  assignee    text,
  reason      text,
  attempts    integer not null default 1,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (account_id, cdr_id)
);
alter table public.call_tasks enable row level security;
