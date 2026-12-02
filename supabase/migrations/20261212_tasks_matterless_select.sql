-- ── Tasks with no matter: read by the roles that read every matter ─────
--
-- RFC 0001 section L (docs/rfcs/0001-implementation-spec.md, L2), decided
-- 2026-12-01: partners — and the other roles has_matter_access() admits to
-- every matter — read every task; a lawyer reads the tasks on matters whose
-- team they are on, plus any task assigned to them (through the Tasks app,
-- lib/core/tasks.ts, never through a wider policy).
--
-- `tasks.matter_id` is nullable, and has_matter_access() needs the matter row,
-- so a task with no matter was read by no JWT at all, partners included. This
-- adds one arm to `tasks_matter_select` for exactly that case. The role list
-- is has_matter_access()'s own (20260823_rls_firm_helpers.sql), not a new
-- one: a task with no matter is read by whoever reads every matter's tasks.
-- The firm conjunct stays, in the initplan form 20261029_rls_policies_initplan
-- gave every policy. A service account falls through current_role() like a
-- person, so an admin-level account reads these and a lawyer-level one does
-- not — the same as a matter.
--
-- `tasks_matter_write` is unchanged: nobody writes a task with no matter
-- through PostgREST, which is what it was before.
--
-- `tasks_staff_select` (a firm-wide staff read tried during section K and
-- taken out before it reached the test instance) is dropped if a local stack
-- still carries it, so this policy is the only read on `tasks` everywhere.

drop policy if exists "tasks_staff_select" on public.tasks;

drop policy if exists "tasks_matter_select" on public.tasks;
create policy "tasks_matter_select" on public.tasks
  for select to authenticated
  using (
    firm_id = (select public.current_firm_id())
    and (
      public.has_matter_access(matter_id)
      or (
        matter_id is null
        and (select public."current_role"()) in
          ('partner', 'admin', 'super_user', 'finance', 'chief_liaison_officer', 'liaison_officer')
      )
    )
  );
