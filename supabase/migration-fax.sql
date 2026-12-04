-- Fax, through HumbleFax (lib/fax.ts). HumbleFax is one reseller account
-- holding many customers' fax numbers, so this says which numbers belong to
-- which portal account; every list, download and send is checked against
-- it. Safe to re-run.
--
-- Server-only (no policies: nothing but the service role reads or writes
-- them), like call_tasks.

create table if not exists public.fax_numbers (
  -- 11 digits, 1 first, as HumbleFax writes it.
  number      text primary key check (number ~ '^1[0-9]{10}$'),
  account_id  uuid not null references public.accounts(id) on delete cascade,
  label       text not null default '',
  created_at  timestamptz not null default now()
);
create index if not exists fax_numbers_account on public.fax_numbers (account_id);
alter table public.fax_numbers enable row level security;

-- Faxes sent from the portal, so the list can say who sent each one
-- (HumbleFax only knows "the API"). `uuid` is the tag sent with the fax.
create table if not exists public.fax_sends (
  uuid           text primary key,
  account_id     uuid not null references public.accounts(id) on delete cascade,
  hf_id          text,
  from_number    text not null,
  to_numbers     text[] not null default '{}',
  sent_by_email  text not null,
  sent_by_name   text not null default '',
  created_at     timestamptz not null default now()
);
create index if not exists fax_sends_account on public.fax_sends (account_id, created_at desc);
alter table public.fax_sends enable row level security;

-- Atlantis's own: the "Atlantis Fax Relay" number on HumbleFax.
insert into public.fax_numbers (number, account_id, label)
select '18057653002', id, 'Atlantis Fax Relay' from public.accounts where is_home
on conflict (number) do nothing;
