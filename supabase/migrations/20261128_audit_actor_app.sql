-- ── Audit actors: an app, and the system itself ────────────────────────
--
-- RFC 0001 (docs/rfcs/0001-implementation-spec.md, A2). Two more kinds of
-- actor can change a firm's records: an app acting through the API (D) and
-- Lumilex itself (a catalog suspension, a grandfathered install). Neither is a
-- person, and recording either under `human` or `operator` would put a change
-- in a firm's log under an actor who did not make it.
--
-- `audit_log_human_has_actor` stays: app and system rows carry `performed_by`
-- too (the installation, or 'system').
--
-- The three new columns are plain, with no foreign key, so the trail outlives
-- the installation and the token it names.

alter table public.audit_log drop constraint if exists audit_log_actor_type_check;
alter table public.audit_log
  add constraint audit_log_actor_type_check
  check (actor_type in ('human', 'agent', 'operator', 'app', 'system'));

alter table public.audit_log add column if not exists app_id text;
alter table public.audit_log add column if not exists app_installation_id uuid;
alter table public.audit_log add column if not exists api_token_id uuid;

create index if not exists audit_log_app_installation_idx
  on public.audit_log (app_installation_id, created_at desc)
  where actor_type = 'app';
