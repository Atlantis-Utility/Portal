-- Phones running the Atlantis Portal app (mobile/), for push notifications
-- (lib/push.ts). One row per phone; a phone that signs in as somebody else
-- moves to them. Only the server reads or writes it.

create table if not exists public.push_devices (
  token text primary key,
  account_id uuid not null references public.accounts(id) on delete cascade,
  email text not null,
  platform text not null check (platform in ('android', 'ios')),
  app_version text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create index if not exists push_devices_account_idx on public.push_devices (account_id, email);

alter table public.push_devices enable row level security;
-- No browser policies: the service role reads and writes it.

notify pgrst, 'reload schema';
