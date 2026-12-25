-- AI features, each switched on per account in Settings -> AI features
-- (lib/ai/features.ts). The assistant (ai_assistant) and follow-up tasks from
-- calls (ai_call_tasks) already have their columns; this adds call summaries,
-- which until now were written for anyone wherever the AI key was set.
-- Everything starts off.

alter table public.accounts add column if not exists ai_call_summaries boolean not null default false;

notify pgrst, 'reload schema';
