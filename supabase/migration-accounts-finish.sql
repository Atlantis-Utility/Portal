-- Customer accounts, step 2 of 2. Run AFTER migration-accounts.sql AND after
-- the code that ships with it is live. Safe to re-run.
--
-- Step 1 left two switch-over allowances so the old code kept working while
-- it was still deployed. With the new code live, neither is needed, and
-- both would be wrong once customers sign in:
--
--   * A write with no account named defaulted to Atlantis. From now on a
--     server write must name its account (the new code always does), and
--     one that doesn't fails instead of landing in Atlantis's data.
--   * The old single-column keys (extension "100", a session id, a contact
--     key) were unique across ALL accounts. Every customer has an extension
--     100, so those keys are dropped; the per-account ones from step 1 stay.
--
-- Invite customers only after this has run.

do $$
declare
  t text;
begin
  foreach t in array array[
    'employees', 'tasks', 'notes', 'message_threads', 'message_senders',
    'conversation_access', 'phone_extensions', 'contact_notes', 'call_summaries',
    'workflows', 'workflow_runs', 'integrations', 'external_contacts',
    'integration_events', 'google_contact_links', 'google_contacts', 'user_profiles'
  ]
  loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;
    execute format('alter table public.%I alter column account_id set default public.erp_current_account()', t);
  end loop;
end $$;

-- Drops every primary key / unique constraint on a table that covers
-- exactly the given column, whatever it was named.
create or replace function pg_temp.drop_single_key(p_table text, p_column text) returns void
language plpgsql as $$
declare
  c record;
begin
  if to_regclass('public.' || p_table) is null then
    return;
  end if;
  for c in
    select con.conname
      from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
      join pg_namespace n on n.oid = rel.relnamespace and n.nspname = 'public'
     where rel.relname = p_table
       and con.contype in ('p', 'u')
       and array_length(con.conkey, 1) = 1
       and (select attname from pg_attribute where attrelid = rel.oid and attnum = con.conkey[1]) = p_column
  loop
    execute format('alter table public.%I drop constraint %I', p_table, c.conname);
  end loop;
end $$;

-- Promotes a unique index to the table's primary key, so an upsert that
-- names no conflict target (the browser's, on message_threads) uses it.
create or replace function pg_temp.key_from_index(p_table text, p_index text) returns void
language plpgsql as $$
begin
  if to_regclass('public.' || p_table) is null or to_regclass('public.' || p_index) is null then
    return;
  end if;
  if exists (select 1 from pg_constraint con join pg_class rel on rel.oid = con.conrelid
              where rel.relname = p_table and con.contype = 'p') then
    return;
  end if;
  execute format('alter table public.%I add primary key using index %I', p_table, p_index);
end $$;

do $$
begin
  perform pg_temp.drop_single_key('phone_extensions', 'extension');

  drop index if exists public.google_contact_links_extension;

  perform pg_temp.drop_single_key('contact_notes', 'contact_key');
  perform pg_temp.key_from_index('contact_notes', 'contact_notes_account_key');

  perform pg_temp.drop_single_key('conversation_access', 'session_id');
  perform pg_temp.key_from_index('conversation_access', 'conversation_access_account_session');

  perform pg_temp.drop_single_key('message_threads', 'session_id');
  perform pg_temp.key_from_index('message_threads', 'message_threads_account_session');

  perform pg_temp.drop_single_key('message_senders', 'message_id');
  perform pg_temp.key_from_index('message_senders', 'message_senders_account_message');

  perform pg_temp.drop_single_key('call_summaries', 'cdr_id');
  perform pg_temp.key_from_index('call_summaries', 'call_summaries_account_cdr');
end $$;

-- user_profiles may still be a login with no account yet (a first sign-in);
-- it keeps a nullable account_id.
alter table public.user_profiles alter column account_id drop not null;
