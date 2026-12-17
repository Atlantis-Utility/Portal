-- Tags on the Calendar: a day ("day:2026-12-17", shared by the account) or
-- someone's Outlook meeting ("outlook:<email>:<event id>", theirs alone).
-- Portal meetings keep their tags on the task card, as before. Tags are the
-- account's conversation tags (message_tag_sets), so colours match
-- everywhere.
--
-- Run once in the Supabase SQL editor. Safe to re-run.
-- RLS on, no policies: only the API (service key) reads and writes it.

create table if not exists public.calendar_tags (
  account_id  uuid not null references public.accounts (id) on delete cascade,
  item_key    text not null,
  tags        text[] not null default '{}',
  updated_by  text not null default '',
  updated_at  timestamptz not null default now(),
  primary key (account_id, item_key)
);

alter table public.calendar_tags enable row level security;
