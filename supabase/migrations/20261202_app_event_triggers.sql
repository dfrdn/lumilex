-- ── The event catalog, as triggers ──────────────────────────────────────
--
-- RFC 0001 (docs/rfcs/0001-implementation-spec.md, 0.3 and E2). One AFTER
-- trigger function per source table, each calling emit_app_event()
-- (20261202_app_events.sql), which writes nothing unless an installation of
-- the firm consented to the type. lib/events/catalog.test.ts reads this file
-- and holds the types emitted here equal to the catalog, both ways.
--
-- A payload carries ids and the names of the fields that changed; from/to
-- only for enum-like fields (statuses). Never free text, names or amounts.
-- `{}` beside a field name means "this changed", with nothing more said.
--
-- The UPDATE triggers name their columns and carry a WHEN clause, so a write
-- that changes none of them never calls the function at all.
--
-- Every function is SECURITY DEFINER (it must call emit_app_event, which no
-- API role may) and EXECUTE is revoked from every API role: EXECUTE on a
-- trigger function is checked at CREATE TRIGGER, never when it fires
-- (20260926_revoke_trigger_function_execute.sql).

-- ── deliverables ──
create or replace function public.app_events_deliverables()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform public.emit_app_event(new.firm_id, 'deliverable.created', 'deliverable', new.notion_id, new.matter_id, '{}'::jsonb);
    return null;
  end if;
  if new.status is distinct from old.status then
    perform public.emit_app_event(new.firm_id, 'deliverable.status_changed', 'deliverable', new.notion_id, new.matter_id,
      jsonb_build_object('status', jsonb_build_object('from', old.status, 'to', new.status)));
    if public.deliverable_status_is_finalized(new.status) and not coalesce(public.deliverable_status_is_finalized(old.status), false) then
      perform public.emit_app_event(new.firm_id, 'deliverable.filed', 'deliverable', new.notion_id, new.matter_id,
        jsonb_build_object('status', jsonb_build_object('from', old.status, 'to', new.status)));
    end if;
  end if;
  if new.currently_with_ids is distinct from old.currently_with_ids then
    perform public.emit_app_event(new.firm_id, 'deliverable.assigned', 'deliverable', new.notion_id, new.matter_id,
      jsonb_build_object('currently_with_ids', '{}'::jsonb));
  end if;
  return null;
end;
$$;
revoke execute on function public.app_events_deliverables() from public, anon, authenticated, service_role;
drop trigger if exists app_events_deliverables_insert on public.deliverables;
create trigger app_events_deliverables_insert after insert on public.deliverables
  for each row execute function public.app_events_deliverables();
drop trigger if exists app_events_deliverables_update on public.deliverables;
create trigger app_events_deliverables_update after update of status, currently_with_ids on public.deliverables
  for each row when (old.status is distinct from new.status or old.currently_with_ids is distinct from new.currently_with_ids)
  execute function public.app_events_deliverables();

-- ── tasks ──
create or replace function public.app_events_tasks()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform public.emit_app_event(new.firm_id, 'task.created', 'task', new.notion_id, new.matter_id, '{}'::jsonb);
    return null;
  end if;
  if new.assignee_ids is distinct from old.assignee_ids then
    perform public.emit_app_event(new.firm_id, 'task.assigned', 'task', new.notion_id, new.matter_id,
      jsonb_build_object('assignee_ids', '{}'::jsonb));
  end if;
  if (new.status = 'Done' and old.status is distinct from 'Done')
     or (coalesce(new.done, false) and not coalesce(old.done, false) and old.status is distinct from 'Done') then
    perform public.emit_app_event(new.firm_id, 'task.completed', 'task', new.notion_id, new.matter_id,
      jsonb_build_object('status', jsonb_build_object('from', old.status, 'to', new.status)));
  end if;
  return null;
end;
$$;
revoke execute on function public.app_events_tasks() from public, anon, authenticated, service_role;
drop trigger if exists app_events_tasks_insert on public.tasks;
create trigger app_events_tasks_insert after insert on public.tasks
  for each row execute function public.app_events_tasks();
drop trigger if exists app_events_tasks_update on public.tasks;
create trigger app_events_tasks_update after update of assignee_ids, status, done on public.tasks
  for each row when (old.assignee_ids is distinct from new.assignee_ids or old.status is distinct from new.status
                     or old.done is distinct from new.done)
  execute function public.app_events_tasks();

-- ── hearings ──
create or replace function public.app_events_hearings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform public.emit_app_event(new.firm_id, 'hearing.scheduled', 'hearing', new.notion_id, new.matter_id, '{}'::jsonb);
    return null;
  end if;
  if new.status = 'Cancelled' and old.status is distinct from 'Cancelled' then
    perform public.emit_app_event(new.firm_id, 'hearing.cancelled', 'hearing', new.notion_id, new.matter_id,
      jsonb_build_object('status', jsonb_build_object('from', old.status, 'to', new.status)));
  elsif new.date is distinct from old.date then
    perform public.emit_app_event(new.firm_id, 'hearing.rescheduled', 'hearing', new.notion_id, new.matter_id,
      jsonb_build_object('date', '{}'::jsonb));
  end if;
  return null;
end;
$$;
revoke execute on function public.app_events_hearings() from public, anon, authenticated, service_role;
drop trigger if exists app_events_hearings_insert on public.hearings;
create trigger app_events_hearings_insert after insert on public.hearings
  for each row execute function public.app_events_hearings();
drop trigger if exists app_events_hearings_update on public.hearings;
create trigger app_events_hearings_update after update of date, status on public.hearings
  for each row when (old.date is distinct from new.date or old.status is distinct from new.status)
  execute function public.app_events_hearings();

-- ── meetings ──
create or replace function public.app_events_meetings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.emit_app_event(new.firm_id, 'meeting.scheduled', 'meeting', new.notion_id, new.matter_id, '{}'::jsonb);
  return null;
end;
$$;
revoke execute on function public.app_events_meetings() from public, anon, authenticated, service_role;
drop trigger if exists app_events_meetings_insert on public.meetings;
create trigger app_events_meetings_insert after insert on public.meetings
  for each row execute function public.app_events_meetings();

-- ── matters ──
create or replace function public.app_events_matters()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform public.emit_app_event(new.firm_id, 'matter.created', 'matter', new.notion_id, new.notion_id, '{}'::jsonb);
  else
    perform public.emit_app_event(new.firm_id, 'matter.status_changed', 'matter', new.notion_id, new.notion_id,
      jsonb_build_object('status', jsonb_build_object('from', old.status, 'to', new.status)));
  end if;
  return null;
end;
$$;
revoke execute on function public.app_events_matters() from public, anon, authenticated, service_role;
drop trigger if exists app_events_matters_insert on public.matters;
create trigger app_events_matters_insert after insert on public.matters
  for each row execute function public.app_events_matters();
drop trigger if exists app_events_matters_update on public.matters;
create trigger app_events_matters_update after update of status on public.matters
  for each row when (old.status is distinct from new.status)
  execute function public.app_events_matters();

-- ── clients ──
create or replace function public.app_events_clients()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.emit_app_event(new.firm_id, 'client.created', 'client', new.notion_id, null, '{}'::jsonb);
  return null;
end;
$$;
revoke execute on function public.app_events_clients() from public, anon, authenticated, service_role;
drop trigger if exists app_events_clients_insert on public.clients;
create trigger app_events_clients_insert after insert on public.clients
  for each row execute function public.app_events_clients();

-- ── dtr (time entries) ──
create or replace function public.app_events_dtr()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.emit_app_event(new.firm_id, 'time_entry.created', 'time_entry', new.notion_id, new.matter_id, '{}'::jsonb);
  return null;
end;
$$;
revoke execute on function public.app_events_dtr() from public, anon, authenticated, service_role;
drop trigger if exists app_events_dtr_insert on public.dtr;
create trigger app_events_dtr_insert after insert on public.dtr
  for each row execute function public.app_events_dtr();

-- ── invoices: entering `sent` (a paid invoice falling back to sent is not a send) ──
create or replace function public.app_events_invoices()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'sent' and coalesce(old.status, '') not in ('sent', 'partial', 'paid') then
    perform public.emit_app_event(new.firm_id, 'invoice.sent', 'invoice', new.id::text, new.matter_id,
      jsonb_build_object('status', jsonb_build_object('from', old.status, 'to', new.status)));
  end if;
  return null;
end;
$$;
revoke execute on function public.app_events_invoices() from public, anon, authenticated, service_role;
drop trigger if exists app_events_invoices_update on public.invoices;
create trigger app_events_invoices_update after update of status on public.invoices
  for each row when (old.status is distinct from new.status and new.status = 'sent')
  execute function public.app_events_invoices();

-- ── invoice_payments ──
create or replace function public.app_events_invoice_payments()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.emit_app_event(new.firm_id, 'payment.recorded', 'payment', new.id::text, null, '{}'::jsonb, new.invoice_id::text);
  return null;
end;
$$;
revoke execute on function public.app_events_invoice_payments() from public, anon, authenticated, service_role;
drop trigger if exists app_events_invoice_payments_insert on public.invoice_payments;
create trigger app_events_invoice_payments_insert after insert on public.invoice_payments
  for each row execute function public.app_events_invoice_payments();

-- ── files ──
create or replace function public.app_events_files()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.emit_app_event(new.firm_id, 'file.uploaded', 'file', new.notion_id, new.matter_id, '{}'::jsonb);
  return null;
end;
$$;
revoke execute on function public.app_events_files() from public, anon, authenticated, service_role;
drop trigger if exists app_events_files_insert on public.files;
create trigger app_events_files_insert after insert on public.files
  for each row execute function public.app_events_files();

-- ── subject_status (the stored reading of a company or mark) ──
create or replace function public.app_events_subject_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_changed jsonb := '{}'::jsonb;
begin
  if new.lifecycle_status is distinct from old.lifecycle_status then
    v_changed := v_changed || jsonb_build_object('lifecycle_status', jsonb_build_object('from', old.lifecycle_status, 'to', new.lifecycle_status));
  end if;
  if new.phase is distinct from old.phase then
    v_changed := v_changed || jsonb_build_object('phase', jsonb_build_object('from', old.phase, 'to', new.phase));
  end if;
  if new.health is distinct from old.health then
    v_changed := v_changed || jsonb_build_object('health', jsonb_build_object('from', old.health, 'to', new.health));
  end if;
  perform public.emit_app_event(new.firm_id, 'subject.status_changed', 'subject', new.subject_id, null, v_changed);
  return null;
end;
$$;
revoke execute on function public.app_events_subject_status() from public, anon, authenticated, service_role;
drop trigger if exists app_events_subject_status_update on public.subject_status;
create trigger app_events_subject_status_update after update of lifecycle_status, phase, health on public.subject_status
  for each row when (old.lifecycle_status is distinct from new.lifecycle_status or old.phase is distinct from new.phase
                     or old.health is distinct from new.health)
  execute function public.app_events_subject_status();
