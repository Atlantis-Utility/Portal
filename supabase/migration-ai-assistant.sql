-- The assistant (the "Ask" button, lib/ai/assistant.ts) is off for every
-- account until an administrator turns it on in Settings -> Workspace.
alter table public.accounts add column if not exists ai_assistant boolean not null default false;
notify pgrst, 'reload schema';
