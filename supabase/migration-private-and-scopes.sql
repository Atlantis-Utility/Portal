-- Private by default, and who decides what someone sees (2026-12-28).
--
-- 1. Notes are their author's, plus the people a note is shared with
--    (data.recipientIds, employee ids). Administrators still read every
--    note on their own account. Before this, everyone on an account could
--    read everyone's notes; only the Notes page hid them.
-- 2. The employee guard also protects the new settings an administrator
--    sets in Edit Profile, so nobody can widen their own:
--    data.messagesScope (lib/messages/scope.ts), data.aiAccess
--    (lib/ai/abilities.ts) and data.dashboard (lib/dashboard-widgets.ts).
--
-- Safe to run more than once.

-- ── 1. Notes ────────────────────────────────────────────────────────────
drop policy if exists "authenticated read/write" on public.notes;
drop policy if exists "author, recipient or admin can read notes" on public.notes;
drop policy if exists "author can write notes" on public.notes;
drop policy if exists "author or recipient can update notes" on public.notes;
drop policy if exists "author or admin can delete notes" on public.notes;

create policy "author, recipient or admin can read notes" on public.notes
  for select to authenticated using (
    (select public.erp_is_admin())
    or author_id = (select public.erp_actor_employee_id())
    or coalesce(data->'recipientIds', '[]'::jsonb) ? (select public.erp_actor_employee_id())
  );

create policy "author can write notes" on public.notes
  for insert to authenticated with check (author_id = (select public.erp_actor_employee_id()));

create policy "author or recipient can update notes" on public.notes
  for update to authenticated using (
    author_id = (select public.erp_actor_employee_id())
    or coalesce(data->'recipientIds', '[]'::jsonb) ? (select public.erp_actor_employee_id())
  ) with check (true);

create policy "author or admin can delete notes" on public.notes
  for delete to authenticated using (
    (select public.erp_is_admin()) or author_id = (select public.erp_actor_employee_id())
  );

-- ── 2. The employee guard ───────────────────────────────────────────────
create or replace function public.employees_guard_access_fields() returns trigger
language plpgsql security definer set search_path = public, auth
as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if new.account_id is distinct from old.account_id then
    raise exception 'An employee can''t be moved to another account';
  end if;
  if lower(coalesce(new.email, '')) <> lower(coalesce(old.email, '')) and not (select public.erp_is_admin()) then
    raise exception 'Only an administrator can change an email address';
  end if;
  if (select public.erp_is_admin()) then
    return new;
  end if;
  if coalesce(new.data->>'accessRole', '') <> coalesce(old.data->>'accessRole', '') then
    raise exception 'Only an administrator can change an access role';
  end if;
  if coalesce(new.data->'access', '[]'::jsonb) <> coalesce(old.data->'access', '[]'::jsonb) then
    raise exception 'Only an administrator can change page access';
  end if;
  if coalesce(new.data->'pageOptions', '[]'::jsonb) <> coalesce(old.data->'pageOptions', '[]'::jsonb) then
    raise exception 'Only an administrator can change permissions';
  end if;
  if coalesce(new.data->'messagesScope', 'null'::jsonb) <> coalesce(old.data->'messagesScope', 'null'::jsonb) then
    raise exception 'Only an administrator can change Messages access';
  end if;
  if coalesce(new.data->'aiAccess', 'null'::jsonb) <> coalesce(old.data->'aiAccess', 'null'::jsonb) then
    raise exception 'Only an administrator can change AI access';
  end if;
  if coalesce(new.data->'dashboard', 'null'::jsonb) <> coalesce(old.data->'dashboard', 'null'::jsonb) then
    raise exception 'Only an administrator can change the dashboard';
  end if;
  return new;
end;
$$;

notify pgrst, 'reload schema';
