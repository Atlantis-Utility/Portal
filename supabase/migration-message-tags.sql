-- Message tags: each account's own list of tags for conversations and tasks
-- (lib/message-tags.ts). One row per account holding the whole list, in
-- order: [{ "key": "urgent", "label": "Urgent", "color": "rose" }, ...].
-- No row = the built-in six; an empty list = the account deleted them all.
--
-- Run once in the Supabase SQL editor. Safe to re-run.
-- Server-only (no policies: nothing but the service role reads or writes it).

create table if not exists public.message_tag_sets (
  account_id  uuid primary key references public.accounts(id) on delete cascade,
  tags        jsonb not null default '[]'::jsonb,
  updated_by  text not null default '',
  updated_at  timestamptz not null default now()
);

alter table public.message_tag_sets enable row level security;
