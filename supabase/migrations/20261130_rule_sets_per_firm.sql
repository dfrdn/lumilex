-- ── Deadline rule sets become per firm ──────────────────────────────────
--
-- RFC 0001 phase 1a (docs/rfcs/0001-implementation-spec.md, C2). Until now
-- `rule_sets` and `rule_deadlines` were global, and `rule_sets_admin_write`
-- admitted any admin, partner or super_user with no firm conjunct, so a firm-A
-- admin could rewrite or delete firm B's rule sets on a shared instance. Both
-- become tenant tables:
--
--   * every system default set, with its deadlines, is copied into every firm,
--     marked source 'content' (it comes from data/rule-sets/ and is re-imported
--     with `npm run content:import`, never edited by hand);
--   * a custom set goes to the firm of the person who made it
--     (`team.person_id`, or the email the route fell back to, when it names
--     staff of exactly one firm), marked source 'firm';
--   * a custom set nobody can attribute is NOT spread to every firm: it moves
--     to rule_sets_legacy_unattributed / rule_deadlines_legacy_unattributed,
--     unreadable through the API, and is listed below with `raise notice`. An
--     operator hands it to its firm with scripts/reassign-rule-set.ts.
--
-- Staff read their own firm's sets. Partners, admins and super_users write
-- only their own firm's 'firm' sets; a 'content' set is read-only for every
-- role (a firm that wants to change one makes a firm copy). The importer's
-- writer, import_rule_set(), is the service role's alone.
--
-- `is_system_default` stays as a generated column (source = 'content') for
-- readers that still ask it. deadline_chains.rule_set_id has no foreign key;
-- readers join on (firm_id, rule_set_id).
--
-- Existing deadline chains keep the dates they were computed with: nothing
-- here recomputes them.
--
-- Safe to re-run: the conversion runs only while rule_sets has no firm_id,
-- and everything after it is create-or-replace or drop-and-create.
--
-- Retake the demo snapshot after this reaches the test project: rule_sets
-- and rule_deadlines are now seeded per firm.

create table if not exists public.rule_sets_legacy_unattributed (
  id                      text primary key,
  name                    text not null,
  trigger_event_label     text not null,
  applicable_matter_types text[] not null default '{}',
  created_by              text,
  updated_at              timestamptz,
  moved_at                timestamptz not null default now()
);

create table if not exists public.rule_deadlines_legacy_unattributed (
  rule_set_id       text not null references public.rule_sets_legacy_unattributed(id) on delete cascade,
  id                text not null,
  label             text not null,
  legal_basis       text not null default '',
  days_from_trigger integer not null,
  calendar_type     text not null,
  depends_on        text,
  entity_type       text not null,
  hearing_type      text,
  is_reglementary   boolean not null default false,
  notes             text not null default '',
  sort_order        integer not null default 0,
  primary key (rule_set_id, id)
);

alter table public.rule_sets_legacy_unattributed enable row level security;
alter table public.rule_deadlines_legacy_unattributed enable row level security;
revoke all on table public.rule_sets_legacy_unattributed from anon, authenticated;
revoke all on table public.rule_deadlines_legacy_unattributed from anon, authenticated;

do $$
declare
  r record;
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'rule_sets' and column_name = 'firm_id'
  ) then
    return;
  end if;

  alter table public.rule_sets add column firm_id uuid references public.firms(id);
  alter table public.rule_deadlines add column firm_id uuid;
  alter table public.rule_sets
    add column source text not null default 'firm' check (source in ('content', 'firm')),
    add column content_version text,
    add column content_sha256 text,
    add column sources jsonb not null default '[]'::jsonb,
    add column publisher text;

  alter table public.rule_deadlines drop constraint if exists rule_deadlines_rule_set_id_fkey;
  alter table public.rule_deadlines drop constraint if exists rule_deadlines_pkey;
  alter table public.rule_sets drop constraint if exists rule_sets_pkey;

  -- A custom set belongs to the firm of the person who made it, when exactly
  -- one firm has that person (the route stored person_id, or the email when a
  -- session had none).
  update public.rule_sets rs
     set firm_id = owner.firm_id
    from (
      select rs2.id, min(t.firm_id::text)::uuid as firm_id
        from public.rule_sets rs2
        join public.team t
          on t.person_id = rs2.created_by
          or (t.email <> '' and lower(t.email) = lower(rs2.created_by))
       where not rs2.is_system_default
       group by rs2.id
      having count(distinct t.firm_id) = 1
    ) owner
   where rs.id = owner.id;

  update public.rule_deadlines d
     set firm_id = rs.firm_id
    from public.rule_sets rs
   where rs.id = d.rule_set_id and rs.firm_id is not null;

  -- Nobody can say whose it is: set aside, never spread to every firm.
  for r in
    select id, name, created_by from public.rule_sets
     where firm_id is null and not is_system_default
     order by id
  loop
    raise notice 'rule set % (%) made by % names no firm; moved to rule_sets_legacy_unattributed — reassign it with scripts/reassign-rule-set.ts',
      r.id, r.name, coalesce(r.created_by, 'nobody');
  end loop;

  insert into public.rule_sets_legacy_unattributed (id, name, trigger_event_label, applicable_matter_types, created_by, updated_at)
  select id, name, trigger_event_label, applicable_matter_types, created_by, updated_at
    from public.rule_sets
   where firm_id is null and not is_system_default
  on conflict (id) do nothing;

  insert into public.rule_deadlines_legacy_unattributed (
    rule_set_id, id, label, legal_basis, days_from_trigger, calendar_type, depends_on,
    entity_type, hearing_type, is_reglementary, notes, sort_order
  )
  select d.rule_set_id, d.id, d.label, d.legal_basis, d.days_from_trigger, d.calendar_type, d.depends_on,
         d.entity_type, d.hearing_type, d.is_reglementary, d.notes, d.sort_order
    from public.rule_deadlines d
    join public.rule_sets rs on rs.id = d.rule_set_id
   where rs.firm_id is null and not rs.is_system_default
  on conflict (rule_set_id, id) do nothing;

  delete from public.rule_deadlines d
   using public.rule_sets rs
   where rs.id = d.rule_set_id and rs.firm_id is null and not rs.is_system_default;
  delete from public.rule_sets where firm_id is null and not is_system_default;

  -- The system defaults, into every firm, as content.
  insert into public.rule_sets (
    firm_id, id, name, trigger_event_label, applicable_matter_types, is_system_default,
    created_by, updated_at, source
  )
  select f.id, rs.id, rs.name, rs.trigger_event_label, rs.applicable_matter_types, true,
         null, rs.updated_at, 'content'
    from public.rule_sets rs
   cross join public.firms f
   where rs.firm_id is null;

  insert into public.rule_deadlines (
    firm_id, rule_set_id, id, label, legal_basis, days_from_trigger, calendar_type, depends_on,
    entity_type, hearing_type, is_reglementary, notes, sort_order
  )
  select f.id, d.rule_set_id, d.id, d.label, d.legal_basis, d.days_from_trigger, d.calendar_type, d.depends_on,
         d.entity_type, d.hearing_type, d.is_reglementary, d.notes, d.sort_order
    from public.rule_deadlines d
   cross join public.firms f
   where d.firm_id is null;

  delete from public.rule_deadlines where firm_id is null;
  delete from public.rule_sets where firm_id is null;

  update public.rule_sets set source = case when is_system_default then 'content' else 'firm' end;

  alter table public.rule_sets alter column firm_id set not null;
  alter table public.rule_deadlines alter column firm_id set not null;
  alter table public.rule_sets add primary key (firm_id, id);
  alter table public.rule_deadlines add primary key (firm_id, rule_set_id, id);
  alter table public.rule_deadlines
    add constraint rule_deadlines_rule_set_fkey
    foreign key (firm_id, rule_set_id) references public.rule_sets (firm_id, id) on delete cascade;

  alter table public.rule_sets drop column is_system_default;
  alter table public.rule_sets
    add column is_system_default boolean generated always as (source = 'content') stored;
end;
$$;

create index if not exists rule_sets_firm_source on public.rule_sets (firm_id, source);

-- Who checked a content set against its source, as its file says (empty for
-- the sets carried over from the old constants until someone has).
alter table public.rule_sets add column if not exists checked_by jsonb not null default '[]'::jsonb;

-- ── Who reads and writes ────────────────────────────────────────────────

alter table public.rule_sets enable row level security;
alter table public.rule_deadlines enable row level security;
revoke all on table public.rule_sets from anon;
revoke all on table public.rule_deadlines from anon;

drop policy if exists rule_sets_admin_write on public.rule_sets;
drop policy if exists rule_sets_authenticated_select on public.rule_sets;
drop policy if exists rule_sets_staff_select on public.rule_sets;
drop policy if exists rule_sets_editor_write on public.rule_sets;
drop policy if exists rule_deadlines_admin_write on public.rule_deadlines;
drop policy if exists rule_deadlines_authenticated_select on public.rule_deadlines;
drop policy if exists rule_deadlines_staff_select on public.rule_deadlines;
drop policy if exists rule_deadlines_editor_write on public.rule_deadlines;

create policy rule_sets_staff_select on public.rule_sets
  for select to authenticated
  using (firm_id = (select public.current_firm_id()) and (select public.current_person_id()) is not null);

create policy rule_sets_editor_write on public.rule_sets
  for all to authenticated
  using (
    firm_id = (select public.current_firm_id())
    and (select public.current_role()) = any (array['partner', 'admin', 'super_user'])
    and source = 'firm'
  )
  with check (
    firm_id = (select public.current_firm_id())
    and (select public.current_role()) = any (array['partner', 'admin', 'super_user'])
    and source = 'firm'
  );

create policy rule_deadlines_staff_select on public.rule_deadlines
  for select to authenticated
  using (firm_id = (select public.current_firm_id()) and (select public.current_person_id()) is not null);

create policy rule_deadlines_editor_write on public.rule_deadlines
  for all to authenticated
  using (
    firm_id = (select public.current_firm_id())
    and (select public.current_role()) = any (array['partner', 'admin', 'super_user'])
    and exists (
      select 1 from public.rule_sets rs
       where rs.firm_id = rule_deadlines.firm_id and rs.id = rule_deadlines.rule_set_id and rs.source = 'firm'
    )
  )
  with check (
    firm_id = (select public.current_firm_id())
    and (select public.current_role()) = any (array['partner', 'admin', 'super_user'])
    and exists (
      select 1 from public.rule_sets rs
       where rs.firm_id = rule_deadlines.firm_id and rs.id = rule_deadlines.rule_set_id and rs.source = 'firm'
    )
  );

-- ── The importer's writer ───────────────────────────────────────────────
--
-- import_rule_set(p_firm_id, p_set, p_dry_run): one data/rule-sets/<id>.json,
-- already checked by lib/content/schema, into one firm. Replaces the set's
-- deadlines in the same transaction. Never touches a 'firm' set of the same
-- id — that is the firm's own and the answer is 'refused_firm_owned'. A set
-- whose content hash is unchanged is left alone ('unchanged'). The hash is
-- taken here, over the jsonb itself, so the TypeScript side cannot claim one.
-- With p_dry_run it answers the same question and writes nothing, so a dry
-- run of content:import predicts exactly what the import will do.
--
-- Returns created | updated | unchanged | refused_firm_owned.
-- SECURITY INVOKER, executable by service_role alone.
drop function if exists public.import_rule_set(uuid, jsonb);
create or replace function public.import_rule_set(p_firm_id uuid, p_set jsonb, p_dry_run boolean default false)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id text := p_set->>'id';
  v_sha text := 'sha256:' || encode(sha256(convert_to(p_set::text, 'UTF8')), 'hex');
  v_source text;
  v_existing_sha text;
begin
  if p_firm_id is null then
    raise exception 'import_rule_set: a firm is required' using errcode = '22004';
  end if;
  if v_id is null or v_id !~ '^[a-z0-9_]+$' then
    raise exception 'import_rule_set: invalid rule set id %', coalesce(v_id, '(none)') using errcode = '22023';
  end if;
  if coalesce(jsonb_typeof(p_set->'deadlines'), 'null') <> 'array' or jsonb_array_length(p_set->'deadlines') = 0 then
    raise exception 'import_rule_set: % has no deadlines', v_id using errcode = '22023';
  end if;

  select source, content_sha256 into v_source, v_existing_sha
    from public.rule_sets
   where firm_id = p_firm_id and id = v_id
   for update;

  if v_source = 'firm' then
    return 'refused_firm_owned';
  end if;
  if v_source = 'content' and v_existing_sha = v_sha then
    return 'unchanged';
  end if;
  if p_dry_run then
    return case when v_source is null then 'created' else 'updated' end;
  end if;

  insert into public.rule_sets (
    firm_id, id, name, trigger_event_label, applicable_matter_types, source,
    content_version, content_sha256, sources, checked_by, publisher, created_by, updated_at
  ) values (
    p_firm_id, v_id, p_set->>'name', p_set->>'triggerEventLabel',
    coalesce(array(select jsonb_array_elements_text(p_set->'applicableMatterTypes')), '{}'),
    'content', p_set->>'version', v_sha, coalesce(p_set->'sources', '[]'::jsonb),
    coalesce(p_set->'checkedBy', '[]'::jsonb), p_set->>'publisher', null, now()
  )
  on conflict (firm_id, id) do update
     set name = excluded.name,
         trigger_event_label = excluded.trigger_event_label,
         applicable_matter_types = excluded.applicable_matter_types,
         content_version = excluded.content_version,
         content_sha256 = excluded.content_sha256,
         sources = excluded.sources,
         checked_by = excluded.checked_by,
         publisher = excluded.publisher,
         updated_at = now()
   where public.rule_sets.source = 'content';

  delete from public.rule_deadlines where firm_id = p_firm_id and rule_set_id = v_id;
  insert into public.rule_deadlines (
    firm_id, rule_set_id, id, label, legal_basis, days_from_trigger, calendar_type, depends_on,
    entity_type, hearing_type, is_reglementary, notes, sort_order
  )
  select p_firm_id, v_id, d->>'id', d->>'label', coalesce(d->>'legalBasis', ''),
         (d->>'daysFromTrigger')::integer, d->>'calendarType', d->>'dependsOn',
         d->>'entityType', d->>'hearingType', coalesce((d->>'isReglementary')::boolean, false),
         coalesce(d->>'notes', ''), (ord - 1)::integer
    from jsonb_array_elements(p_set->'deadlines') with ordinality as t(d, ord);

  return case when v_source is null then 'created' else 'updated' end;
end;
$$;

revoke execute on function public.import_rule_set(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.import_rule_set(uuid, jsonb, boolean) to service_role;

-- ── Handing an unattributed set to its firm ─────────────────────────────
--
-- reassign_legacy_rule_set(p_set_id, p_firm_id): moves one set out of the
-- legacy tables into a firm, as that firm's own ('firm'). Refuses when the
-- firm already has a set of that id. Run by scripts/reassign-rule-set.ts.
-- SECURITY INVOKER, executable by service_role alone.
create or replace function public.reassign_legacy_rule_set(p_set_id text, p_firm_id uuid)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_set public.rule_sets_legacy_unattributed%rowtype;
begin
  if p_firm_id is null or not exists (select 1 from public.firms where id = p_firm_id) then
    raise exception 'reassign_legacy_rule_set: no such firm' using errcode = 'P0002';
  end if;
  select * into v_set from public.rule_sets_legacy_unattributed where id = p_set_id for update;
  if not found then
    raise exception 'reassign_legacy_rule_set: no unattributed rule set %', p_set_id using errcode = 'P0002';
  end if;
  if exists (select 1 from public.rule_sets where firm_id = p_firm_id and id = p_set_id) then
    raise exception 'reassign_legacy_rule_set: the firm already has a rule set %', p_set_id using errcode = '23505';
  end if;

  insert into public.rule_sets (
    firm_id, id, name, trigger_event_label, applicable_matter_types, source, created_by, updated_at
  ) values (
    p_firm_id, v_set.id, v_set.name, v_set.trigger_event_label, v_set.applicable_matter_types, 'firm',
    v_set.created_by, coalesce(v_set.updated_at, now())
  );
  insert into public.rule_deadlines (
    firm_id, rule_set_id, id, label, legal_basis, days_from_trigger, calendar_type, depends_on,
    entity_type, hearing_type, is_reglementary, notes, sort_order
  )
  select p_firm_id, d.rule_set_id, d.id, d.label, d.legal_basis, d.days_from_trigger, d.calendar_type, d.depends_on,
         d.entity_type, d.hearing_type, d.is_reglementary, d.notes, d.sort_order
    from public.rule_deadlines_legacy_unattributed d
   where d.rule_set_id = p_set_id;

  delete from public.rule_sets_legacy_unattributed where id = p_set_id;
  return 'reassigned';
end;
$$;

revoke execute on function public.reassign_legacy_rule_set(text, uuid) from public, anon, authenticated;
grant execute on function public.reassign_legacy_rule_set(text, uuid) to service_role;
