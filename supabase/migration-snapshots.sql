-- Saved copies of slow phone-system reads (lib/snapshots.ts): every
-- extension's voicemail, and a customer's phone-system overview for the
-- assistant. Reading them live took 10-16 seconds, and the in-memory cache
-- is empty whenever the server has just started, which on the live site is
-- most of the time. One row per account and kind; only the server reads or
-- writes them.

create table if not exists public.snapshots (
  account_id uuid not null references public.accounts(id) on delete cascade,
  kind text not null,
  data jsonb not null,
  fetched_at timestamptz not null default now(),
  primary key (account_id, kind)
);

alter table public.snapshots enable row level security;
-- No browser policies: the service role reads and writes them.

notify pgrst, 'reload schema';
