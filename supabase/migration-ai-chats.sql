-- The assistant's saved conversations (components/assistant/Assistant.tsx,
-- /api/ai/chats). One row per conversation, per person (by email, so the
-- portal and the ERP share the same history). Only the server reads or
-- writes them, always naming the account and the person's email.

create table if not exists public.ai_chats (
  id uuid primary key,
  account_id uuid not null references public.accounts(id) on delete cascade,
  email text not null,
  title text not null default '',
  messages jsonb not null default '[]'::jsonb,
  outcomes jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ai_chats_owner on public.ai_chats (account_id, lower(email), updated_at desc);

alter table public.ai_chats enable row level security;
-- No browser policies: the API routes use the service role and check the caller.

notify pgrst, 'reload schema';
