-- Phone-system jobs: the write-up of every customer phone-system change made
-- on request (holiday closures, routing changes, new menus...), end to end.
--
-- pbx_changes records each single write. A job ties them together with what
-- was asked, what the system looked like before (the full snapshot), the
-- plan, the checks run afterwards, and how and when to put it back. The
-- process that fills it in is in AGENTS.md ("Phone-system change requests").

create table if not exists public.pbx_jobs (
  id               bigserial primary key,
  account_id       uuid not null references public.accounts(id) on delete cascade,
  title            text not null,
  -- What was asked, in the requester's words.
  request          text not null default '',
  requested_by     text not null default '',
  done_by          text not null default '',
  -- planned -> tested (on a demo account) -> done -> reverted | failed
  status           text not null default 'planned' check (status in ('planned', 'tested', 'done', 'reverted', 'failed')),
  -- The call flow before, in plain words, and the raw configuration read.
  flow_before      text not null default '',
  snapshot_before  jsonb,
  -- What was changed and why, step by step.
  plan             jsonb not null default '[]',
  -- Where it was tried first (e.g. AT Demo) and what was learned there.
  trial            jsonb not null default '{}',
  -- pbx_changes ids of the writes this job made.
  change_ids       bigint[] not null default '{}',
  -- Every verification round: when, what was compared, issues found.
  verification     jsonb not null default '[]',
  flow_after       text not null default '',
  -- Temporary changes: when they must be put back, and how.
  revert_by        timestamptz,
  revert_plan      jsonb not null default '[]',
  reverted_at      timestamptz,
  notes            text not null default '',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists pbx_jobs_account_time on public.pbx_jobs (account_id, created_at desc);
create index if not exists pbx_jobs_revert_due on public.pbx_jobs (revert_by) where reverted_at is null and status = 'done';
alter table public.pbx_jobs enable row level security;
-- No browser policy: written and read by the server (service role) only, like pbx_changes.

notify pgrst, 'reload schema';
