-- Who can see a task: just me, selected people, or everyone (2026-12-17).
--
-- A task's data now carries `visibility` ("personal", "selected",
-- "company"; unset = "personal") and `sharedWith` (employee names, like
-- `assignees`). On top of the existing rule (administrators, the people
-- assigned, and whoever created it):
--   * "selected": the people named in sharedWith can see and work it;
--   * "company": everyone on the account can.
-- The restrictive "same account" policy still applies, so "everyone" never
-- reaches another customer.
--
-- Run once in the Supabase SQL editor, after migration-record-access.sql.
-- Safe to re-run.

create or replace function task_shared_with_actor(p_data jsonb) returns boolean
language sql stable security definer set search_path = public
as $$
  select case
    when p_data->>'visibility' = 'company' then true
    when p_data->>'visibility' <> 'selected' or p_data->>'visibility' is null then false
    when (select erp_actor_employee_name()) is null then false
    when jsonb_typeof(p_data->'sharedWith') <> 'array' then false
    else exists (select 1 from jsonb_array_elements_text(p_data->'sharedWith') a
       where lower(btrim(a)) = lower(btrim((select erp_actor_employee_name()))))
  end;
$$;

drop policy if exists "assignee, creator, or admin can read tasks" on tasks;
drop policy if exists "assignee, creator, or admin can update tasks" on tasks;
drop policy if exists "assignee, creator, or admin can delete tasks" on tasks;

create policy "assignee, creator, or admin can read tasks" on tasks
  for select using ((select erp_is_admin())
    or task_assigned_to_actor(data)
    or task_shared_with_actor(data)
    or (data->>'createdBy' is not null and data->>'createdBy' = (select erp_actor_employee_id())));

create policy "assignee, creator, or admin can update tasks" on tasks
  for update using (
    (select erp_is_admin())
    or task_assigned_to_actor(data)
    or task_shared_with_actor(data)
    or (data->>'createdBy' is not null and data->>'createdBy' = (select erp_actor_employee_id()))
  ) with check (true);

-- Deleting stays with administrators, the people assigned and the creator:
-- someone a task is only shared with can work it, not remove it.
create policy "assignee, creator, or admin can delete tasks" on tasks
  for delete using (
    (select erp_is_admin())
    or task_assigned_to_actor(data)
    or (data->>'createdBy' is not null and data->>'createdBy' = (select erp_actor_employee_id()))
  );

notify pgrst, 'reload schema';
