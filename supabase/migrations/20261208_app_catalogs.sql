-- ── The catalog: signed lists of apps and content packs ──────────────────
--
-- RFC 0001 (docs/rfcs/0001-implementation-spec.md, J2). Whoever runs a
-- Lumilex instance may trust one or more catalogs: a JSON document at an
-- https address, signed with Ed25519 by keys the operator pinned here. The
-- daily cron (/api/cron/app-catalog) fetches each one, refuses it unless the
-- signature verifies with a pinned key, its sequence moved forward and it
-- expires within fourteen days, and caches the last good copy. Firms browse
-- the cache on /dashboard/apps/catalog and install from it through the same
-- consent and the same single writer as every other app, with each manifest
-- pinned to the digest the catalog lists.
--
-- All three new tables are global (no firm_id): a catalog is a fact about the
-- instance, not a tenant. RLS on with no policies, so service-role only; read
-- in lib/apps/catalog-store.ts and lib/apps/instance-policy.ts and written in
-- lib/platform/firms.ts, all on the eslint allowlist's global-table groups.
-- `added_by` and `changed_by` are operators' auth_user_ids, as audit rows
-- record them.

create table if not exists public.platform_catalogs (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 80),
  url text not null unique check (url ~ '^https://' and length(url) <= 500),
  -- [{ kid, ed25519_spki_b64 }]: a catalog's maintainers add a key here before
  -- they sign with it, so a rotation never leaves an instance unable to verify.
  public_keys jsonb not null
    check (jsonb_typeof(public_keys) = 'array' and jsonb_array_length(public_keys) between 1 and 5),
  enabled boolean not null default true,
  -- The highest sequence accepted. A catalog at or below it is a rollback,
  -- unless it is byte for byte the one already cached.
  last_sequence bigint not null default 0,
  last_checked_at timestamptz,
  -- Why the last refresh was refused, in a line the operator can act on; null after a good one.
  last_error text check (last_error is null or length(last_error) <= 300),
  added_by uuid not null,
  added_at timestamptz not null default now()
);

create table if not exists public.platform_catalog_cache (
  catalog_id uuid primary key references public.platform_catalogs(id) on delete cascade,
  body jsonb not null,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  sequence bigint not null,
  expires_at timestamptz not null,
  fetched_at timestamptz not null,
  verified_kid text not null
);

-- One row: the instance's own answers.
--   manifest_url_installs  whether a partner may install an app from its
--                          manifest address alone, without a catalog listing
--                          it. Default yes, as before there were catalogs.
--   auto_suspend_revoked   whether a version a trusted catalog revokes is
--                          suspended in every firm on the next sync.
create table if not exists public.platform_settings (
  id boolean primary key default true check (id),
  manifest_url_installs boolean not null default true,
  auto_suspend_revoked boolean not null default true,
  changed_by uuid,
  changed_at timestamptz not null default now()
);
insert into public.platform_settings (id) values (true) on conflict do nothing;

alter table public.platform_catalogs enable row level security;
alter table public.platform_catalog_cache enable row level security;
alter table public.platform_settings enable row level security;
revoke all on table public.platform_catalogs from anon, authenticated;
revoke all on table public.platform_catalog_cache from anon, authenticated;
revoke all on table public.platform_settings from anon, authenticated;

-- ── Storing a verified catalog ──────────────────────────────────────────
--
-- The sequence and the cached copy move together or not at all. Were the
-- sequence to advance and the cache write fail, every later refresh of the
-- same catalog would read as a rollback (same sequence, another digest) until
-- its maintainers published a higher one. The write is conditional on the
-- sequence the refresh read, so of two refreshes at once one stores and the
-- other is told it raced. Called by lib/platform/firms.ts storeVerifiedCatalog.
create or replace function public.store_verified_catalog(
  p_catalog_id uuid,
  p_read_sequence bigint,
  p_body jsonb,
  p_sha256 text,
  p_sequence bigint,
  p_expires_at timestamptz,
  p_kid text
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz := now();
begin
  update public.platform_catalogs
     set last_sequence = p_sequence, last_checked_at = v_now, last_error = null
   where id = p_catalog_id and last_sequence = p_read_sequence;
  if not found then
    return false;
  end if;
  insert into public.platform_catalog_cache (catalog_id, body, sha256, sequence, expires_at, fetched_at, verified_kid)
  values (p_catalog_id, p_body, p_sha256, p_sequence, p_expires_at, v_now, p_kid)
  on conflict (catalog_id) do update
     set body = excluded.body, sha256 = excluded.sha256, sequence = excluded.sequence,
         expires_at = excluded.expires_at, fetched_at = excluded.fetched_at, verified_kid = excluded.verified_kid;
  return true;
end;
$$;

revoke execute on function public.store_verified_catalog(uuid, bigint, jsonb, text, bigint, timestamptz, text) from public, anon, authenticated;
grant execute on function public.store_verified_catalog(uuid, bigint, jsonb, text, bigint, timestamptz, text) to service_role;

-- ── An installation remembers where it came from ────────────────────────
--
-- `catalog_id` is the catalog that listed the manifest at the digest the
-- partner approved; `verified` a snapshot of that listing's review when the
-- review covered exactly that digest (who reviewed it, when, until when,
-- against which checklist). It is for display: the cron clears it when the
-- installation's manifest digest no longer matches what was reviewed.
alter table public.app_installations add column if not exists catalog_id uuid;
alter table public.app_installations add column if not exists verified jsonb;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'app_installations_catalog_fkey') then
    alter table public.app_installations add constraint app_installations_catalog_fkey
      foreign key (catalog_id) references public.platform_catalogs (id) on delete set null;
  end if;
end;
$$;

-- ── Revoked versions ────────────────────────────────────────────────────
--
-- Filled from the trusted catalogs on every refresh: the versions of an app
-- that a catalog says must not run ('*' for every version), the catalog that
-- said so and why. A row whose app nobody revokes any longer is set back to
-- '{}'. The block (`blocked`) stays the operator's own and is never written
-- from a catalog.
alter table public.platform_app_policy add column if not exists revoked_versions text[] not null default '{}';
alter table public.platform_app_policy add column if not exists revoked_reason text not null default '';
alter table public.platform_app_policy add column if not exists revoked_catalog_id uuid;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'platform_app_policy_revoked_reason_length') then
    alter table public.platform_app_policy add constraint platform_app_policy_revoked_reason_length
      check (length(revoked_reason) <= 300);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'platform_app_policy_revoked_catalog_fkey') then
    alter table public.platform_app_policy add constraint platform_app_policy_revoked_catalog_fkey
      foreign key (revoked_catalog_id) references public.platform_catalogs (id) on delete set null;
  end if;
end;
$$;

-- ── A content pack never takes over another publisher's rule set ───────
--
-- A content pack from a catalog imports its rule sets with `publisher` set to
-- their owner: the publisher's proved domain, or `<catalog id>:<publisher id>`
-- when it has none, so one catalog's publisher never matches another's of the
-- same id (lib/apps/catalog.ts contentPackOwner). The sets that ship in
-- data/rule-sets carry none.
-- A set already in the firm from one publisher (or from Lumilex itself) is
-- refused to another, as a firm's own set always was: the answer is
-- `refused_other_publisher`, and nothing is written.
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
  v_publisher text;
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

  select source, content_sha256, publisher into v_source, v_existing_sha, v_publisher
    from public.rule_sets
   where firm_id = p_firm_id and id = v_id
   for update;

  if v_source = 'firm' then
    return 'refused_firm_owned';
  end if;
  if v_source = 'content' and v_publisher is distinct from (p_set->>'publisher') then
    return 'refused_other_publisher';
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
