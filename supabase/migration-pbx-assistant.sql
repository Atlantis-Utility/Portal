-- Phone-system assistant: staff describe a change in words, the AI plans it
-- from a read-only study of the customer's phone system, a staff member
-- approves, the portal carries it out (now or at start_at), verifies it three
-- times and puts it back at revert_by. Builds on migration-pbx-jobs.sql.
--
-- New statuses: approved (waiting for start_at), running (being carried out),
-- discarded (a plan nobody approved).

alter table public.pbx_jobs drop constraint if exists pbx_jobs_status_check;
alter table public.pbx_jobs add constraint pbx_jobs_status_check
  check (status in ('planned', 'tested', 'approved', 'running', 'done', 'reverted', 'failed', 'discarded'));

alter table public.pbx_jobs add column if not exists steps       jsonb not null default '[]';  -- the typed actions the portal carries out
alter table public.pbx_jobs add column if not exists ai          jsonb not null default '{}';  -- the assistant's full answer (understood, can't do, questions)
alter table public.pbx_jobs add column if not exists start_at    timestamptz;                  -- null = as soon as it's approved
alter table public.pbx_jobs add column if not exists approved_by text not null default '';
alter table public.pbx_jobs add column if not exists approved_at timestamptz;
alter table public.pbx_jobs add column if not exists started_at  timestamptz;

create index if not exists pbx_jobs_start_due on public.pbx_jobs (start_at) where status = 'approved';

notify pgrst, 'reload schema';
