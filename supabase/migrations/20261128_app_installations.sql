-- ── Apps a firm has installed, the requests for them, and the consents ─────
--
-- RFC 0001 (docs/rfcs/0001-implementation-spec.md, A2). A firm's switch on a
-- built-in app used to be `firm_integrations.enabled`, written by the platform
-- operator. It is now the firm's own decision: a partner (or, in a firm with
-- no active partner, a lawyer) installs an app after reading what it uses and
-- where it sends the firm's data, an admin asks a partner to, and every such
-- change is recorded with the person and exactly what they were shown.
--
-- `firm_integrations.enabled` stays level 2 of `resolveFeature`. Its only
-- writer from here on is apply_app_change() below, which writes the switch,
-- the installation, the request and the consent row in one transaction.
-- scripts/rls-probe.ts asserts the two agree for every probe firm.
--
-- All three tables are tenant tables, RLS on with no policies: they are read
-- and written through getServiceDbForFirm after the session, and the consent
-- trail is append-only even for the service role.
--
-- Retake the demo snapshot (docs/demo-instance.md) once this reaches the test
-- project: a restore empties these new tenant tables and has nothing to put
-- back, and a switch that is on with no installation reads as needing approval.

create table if not exists public.app_installations (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references public.firms(id) on delete cascade,
  app_id text not null check (app_id ~ '^[a-z0-9-]+(\.[a-z0-9-]+)*$' and length(app_id) <= 120),
  kind text not null check (kind in ('builtin', 'internal', 'connected', 'content')),
  status text not null check (status in ('active', 'needs_reconsent', 'suspended', 'removed')),
  origin text not null check (origin in ('consent', 'provisioned', 'migrated')),
  app_version text not null default 'builtin',
  granted_scopes text[] not null default '{}',
  -- The disclosures as shown when they were granted. Null only for an
  -- installation carried over from the operator's switch ('migrated'), which
  -- counts as having granted every disclosure dated on or before 2026-11-28.
  granted_disclosures jsonb,
  installed_by text,
  requested_by text,
  installed_at timestamptz not null default now(),
  removed_by text,
  removed_at timestamptz,
  suspended_reason text,
  updated_at timestamptz not null default now(),
  constraint app_installations_consent_has_person check (origin <> 'consent' or installed_by is not null),
  constraint app_installations_null_grant_is_migrated check (granted_disclosures is not null or origin = 'migrated')
);
create unique index if not exists app_installations_firm_id_id on public.app_installations (firm_id, id);
create unique index if not exists app_installations_live
  on public.app_installations (firm_id, app_id) where status <> 'removed';
create index if not exists app_installations_firm_status on public.app_installations (firm_id, status);

create table if not exists public.app_install_requests (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references public.firms(id) on delete cascade,
  app_id text not null,
  status text not null check (status in ('pending', 'approved', 'declined', 'withdrawn', 'superseded')),
  -- The consent document the requester saw, and its hash.
  consent_hash text not null,
  consent jsonb not null,
  note text not null default '' check (length(note) <= 500),
  requested_by text not null,
  requested_at timestamptz not null default now(),
  decided_by text,
  decided_at timestamptz,
  decision_note text
);
create unique index if not exists app_install_requests_firm_id_id on public.app_install_requests (firm_id, id);
create unique index if not exists app_install_requests_one_pending
  on public.app_install_requests (firm_id, app_id) where status = 'pending';

create table if not exists public.app_consents (
  id bigint generated always as identity primary key,
  firm_id uuid not null references public.firms(id) on delete cascade,
  app_id text not null,
  installation_id uuid,
  request_id uuid,
  action text not null check (action in (
    'request', 'approve', 'install', 'reconsent', 'grant_disclosure', 'decline',
    'withdraw', 'uninstall', 'narrow', 'grandfathered', 'provisioned', 'suspend', 'unsuspend'
  )),
  actor_type text not null check (actor_type in ('human', 'operator', 'system')),
  actor_id text,
  actor_name text,
  actor_role text,
  consent_hash text not null default '',
  consent jsonb not null default '{}'::jsonb,
  ip_address text,
  created_at timestamptz not null default now(),
  -- Composite, so a consent can never name another firm's installation or request.
  constraint app_consents_installation_fkey
    foreign key (firm_id, installation_id) references public.app_installations (firm_id, id),
  constraint app_consents_request_fkey
    foreign key (firm_id, request_id) references public.app_install_requests (firm_id, id)
);
create index if not exists app_consents_firm_app on public.app_consents (firm_id, app_id, created_at desc);

alter table public.app_installations enable row level security;
alter table public.app_install_requests enable row level security;
alter table public.app_consents enable row level security;
revoke all on table public.app_installations from anon, authenticated;
revoke all on table public.app_install_requests from anon, authenticated;
revoke all on table public.app_consents from anon, authenticated;

drop trigger if exists app_installations_touch on public.app_installations;
create trigger app_installations_touch before update on public.app_installations
  for each row execute function public.touch_updated_at();

-- The consent trail is append-only, for the service role too. A row goes only
-- with its firm: when the firm row is already gone (the `firms … on delete
-- cascade` an operator's teardown runs), or under an explicit
-- `lumilex.firm_teardown`. A probe's teardown deletes the firm and lets the
-- cascade take these.
create or replace function public.app_consents_append_only() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and (
    coalesce(current_setting('lumilex.firm_teardown', true), '') = 'on'
    or not exists (select 1 from public.firms f where f.id = old.firm_id)
  ) then
    return old;
  end if;
  raise exception 'app_consents is append-only' using errcode = '42501';
end;
$$;
revoke execute on function public.app_consents_append_only() from public, anon, authenticated, service_role;

drop trigger if exists app_consents_no_change on public.app_consents;
create trigger app_consents_no_change before update or delete on public.app_consents
  for each row execute function public.app_consents_append_only();

-- ── The one writer ──────────────────────────────────────────────────────
--
-- Every install, request, approval, decline, withdrawal, re-consent,
-- disclosure grant and uninstall goes through here, in one transaction:
--
--   1. lock the unit's live installation rows and the request;
--   2. refuse with PT409 when either is not in the state the caller decided
--      on (`p_expected`): two partners approving at once make one approval.
--      Never 40001: PostgREST retries a serialization failure for ever, so
--      the request would hang and hold a pooled connection while it spins;
--   3. on uninstall, switch the feature off first, so a failure leaves it off;
--   4. write the installation rows, one per app in the unit;
--   5. switch the feature on (install, approve, re-consent). No
--      firm_integrations row is a refusal: registering an integration stays
--      the operator's and provisioning's;
--   6. move the request, and supersede any other pending request in the unit;
--   7. append one app_consents row naming the actor and what they were shown.
--
-- The decision itself (who may) is made before this, in
-- lib/apps/install-rule.ts; this function only refuses to act on a stale one.
-- SECURITY INVOKER and executable by service_role alone.
--
-- p_install: { kind, origin, app_version, granted_disclosures, installed_by, requested_by, removed_by }
-- p_consent: { action, actor_type, actor_id, actor_name, actor_role, consent_hash, consent, ip_address, note }
-- Returns the request id for 'request', 'decline' and 'withdraw', and the
-- first app's installation id otherwise.
create or replace function public.apply_app_change(
  p_firm_id uuid,
  p_effect text,
  p_app_ids text[],
  p_feature text,
  p_expected jsonb,
  p_install jsonb,
  p_consent jsonb,
  p_request_id uuid
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_app text;
  v_status text;
  v_expected_install text := p_expected->>'installation';
  v_expected_request text := p_expected->>'request';
  v_request public.app_install_requests%rowtype;
  v_request_id uuid := p_request_id;
  v_installation_id uuid;
  v_first_installation uuid;
  v_actor text := p_consent->>'actor_id';
begin
  if p_firm_id is null then
    raise exception 'apply_app_change: a firm is required' using errcode = '22004';
  end if;
  if p_effect is null or p_effect not in (
    'install', 'reconsent', 'request', 'approve', 'decline', 'withdraw', 'uninstall', 'grant_disclosure'
  ) then
    raise exception 'apply_app_change: unknown effect %', p_effect using errcode = '22023';
  end if;
  if coalesce(array_length(p_app_ids, 1), 0) = 0 then
    raise exception 'apply_app_change: no app named' using errcode = '22023';
  end if;
  -- Only a decision on a request names one. An install with a request id
  -- would exempt that request from being superseded and file its consent
  -- under a request nobody approved.
  if (p_request_id is null) <> (p_effect not in ('approve', 'decline', 'withdraw')) then
    raise exception 'apply_app_change: % %', p_effect,
      case when p_request_id is null then 'needs a request' else 'names no request' end using errcode = '22023';
  end if;

  -- 1. Lock.
  perform 1 from public.app_installations
   where firm_id = p_firm_id and app_id = any (p_app_ids) and status <> 'removed'
   for update;

  if p_request_id is not null then
    select * into v_request from public.app_install_requests
     where firm_id = p_firm_id and id = p_request_id
     for update;
    if not found then
      raise exception 'apply_app_change: no such request' using errcode = 'P0002';
    end if;
    if not (v_request.app_id = any (p_app_ids)) then
      raise exception 'apply_app_change: the request is for another app' using errcode = '22023';
    end if;
    -- 2a. The request is still what the caller saw.
    if v_expected_request is not null and v_request.status <> v_expected_request then
      raise exception 'apply_app_change: the request is %', v_request.status using errcode = 'PT409';
    end if;
  end if;

  -- 2b. Every app in the unit is still in the state the caller saw.
  if v_expected_install is not null then
    foreach v_app in array p_app_ids loop
      v_status := null;
      select status into v_status from public.app_installations
       where firm_id = p_firm_id and app_id = v_app and status <> 'removed';
      if coalesce(v_status, 'none') <> v_expected_install then
        raise exception 'apply_app_change: % is %', v_app, coalesce(v_status, 'not installed')
          using errcode = 'PT409';
      end if;
    end loop;
  end if;

  -- 3. Off first.
  if p_effect = 'uninstall' and p_feature is not null then
    update public.firm_integrations set enabled = false
     where firm_id = p_firm_id and feature = p_feature;
  end if;

  -- 4. The installation rows.
  if p_effect in ('install', 'approve') then
    foreach v_app in array p_app_ids loop
      v_installation_id := null;
      update public.app_installations
         set status = 'active',
             origin = coalesce(p_install->>'origin', 'consent'),
             app_version = coalesce(p_install->>'app_version', app_version),
             granted_disclosures = p_install->'granted_disclosures',
             installed_by = p_install->>'installed_by',
             requested_by = p_install->>'requested_by',
             installed_at = now(),
             suspended_reason = null
       where firm_id = p_firm_id and app_id = v_app and status <> 'removed'
      returning id into v_installation_id;
      if v_installation_id is null then
        insert into public.app_installations (
          firm_id, app_id, kind, status, origin, app_version,
          granted_disclosures, installed_by, requested_by
        ) values (
          p_firm_id, v_app, coalesce(p_install->>'kind', 'builtin'), 'active',
          coalesce(p_install->>'origin', 'consent'), coalesce(p_install->>'app_version', 'builtin'),
          p_install->'granted_disclosures', p_install->>'installed_by', p_install->>'requested_by'
        )
        returning id into v_installation_id;
      end if;
      v_first_installation := coalesce(v_first_installation, v_installation_id);
    end loop;
  elsif p_effect in ('reconsent', 'grant_disclosure') then
    foreach v_app in array p_app_ids loop
      v_installation_id := null;
      update public.app_installations
         set status = 'active',
             origin = case when p_effect = 'reconsent' then 'consent' else origin end,
             installed_by = case when p_effect = 'reconsent' then coalesce(v_actor, installed_by) else installed_by end,
             granted_disclosures = p_install->'granted_disclosures'
       where firm_id = p_firm_id and app_id = v_app and status <> 'removed'
      returning id into v_installation_id;
      if v_installation_id is null then
        raise exception 'apply_app_change: % is not installed', v_app using errcode = 'P0002';
      end if;
      v_first_installation := coalesce(v_first_installation, v_installation_id);
    end loop;
  elsif p_effect = 'uninstall' then
    foreach v_app in array p_app_ids loop
      v_installation_id := null;
      update public.app_installations
         set status = 'removed', removed_by = p_install->>'removed_by', removed_at = now()
       where firm_id = p_firm_id and app_id = v_app and status <> 'removed'
      returning id into v_installation_id;
      v_first_installation := coalesce(v_first_installation, v_installation_id);
    end loop;
  end if;

  -- 5. On.
  if p_effect in ('install', 'approve', 'reconsent') and p_feature is not null then
    update public.firm_integrations set enabled = true
     where firm_id = p_firm_id and feature = p_feature;
    if not found then
      raise exception 'apply_app_change: % is not registered for this firm', p_feature
        using errcode = 'P0002';
    end if;
  end if;

  -- 6. The request.
  if p_effect = 'request' then
    update public.app_install_requests
       set status = 'superseded', decided_at = now()
     where firm_id = p_firm_id and app_id = any (p_app_ids) and status = 'pending';
    insert into public.app_install_requests (
      firm_id, app_id, status, consent_hash, consent, note, requested_by
    ) values (
      p_firm_id, p_app_ids[1], 'pending', coalesce(p_consent->>'consent_hash', ''),
      coalesce(p_consent->'consent', '{}'::jsonb), coalesce(p_consent->>'note', ''), v_actor
    )
    returning id into v_request_id;
  elsif p_effect in ('approve', 'decline', 'withdraw') then
    update public.app_install_requests
       set status = case p_effect when 'approve' then 'approved' when 'decline' then 'declined' else 'withdrawn' end,
           decided_by = v_actor,
           decided_at = now(),
           decision_note = nullif(p_consent->>'note', '')
     where firm_id = p_firm_id and id = p_request_id;
  end if;
  if p_effect in ('install', 'approve') then
    update public.app_install_requests
       set status = 'superseded', decided_by = v_actor, decided_at = now()
     where firm_id = p_firm_id and app_id = any (p_app_ids) and status = 'pending'
       and id is distinct from p_request_id;
  end if;

  -- 7. The record.
  insert into public.app_consents (
    firm_id, app_id, installation_id, request_id, action, actor_type,
    actor_id, actor_name, actor_role, consent_hash, consent, ip_address
  ) values (
    p_firm_id, p_app_ids[1], v_first_installation, v_request_id,
    coalesce(p_consent->>'action', p_effect), coalesce(p_consent->>'actor_type', 'human'),
    v_actor, p_consent->>'actor_name', p_consent->>'actor_role',
    coalesce(p_consent->>'consent_hash', ''), coalesce(p_consent->'consent', '{}'::jsonb),
    p_consent->>'ip_address'
  );

  return case when p_effect in ('request', 'decline', 'withdraw') then v_request_id else v_first_installation end;
end;
$$;

revoke execute on function public.apply_app_change(uuid, text, text[], text, jsonb, jsonb, jsonb, uuid)
  from public, anon, authenticated;
grant execute on function public.apply_app_change(uuid, text, text[], text, jsonb, jsonb, jsonb, uuid)
  to service_role;

-- ── Every switch already on becomes an installation ─────────────────────
--
-- No firm changes state: each enabled integration of a built-in becomes an
-- active installation of every app on that key, carried over from the
-- operator ('migrated', no recorded grant, so it counts as having granted
-- every disclosure dated on or before 2026-11-28), with a 'grandfathered'
-- consent row by the system. registry.test.ts reads this list and holds it to
-- the registry's own feature → app map.
with feature_apps (feature, app_id) as (
  values
    ('portal', 'client-portal'),
    ('ai_analysis', 'document-analysis'),
    ('ai_analysis', 'affidavit-review'),
    ('ai_search', 'search'),
    ('drafting', 'drafting'),
    ('red_team', 'red-team'),
    ('issuances', 'issuances'),
    ('ai_assistant', 'assistant'),
    ('ai_client_chat', 'portal-chat'),
    ('sharepoint', 'sharepoint'),
    ('docx_pdf', 'word-to-pdf'),
    ('push', 'push')
),
carried as (
  insert into public.app_installations (firm_id, app_id, kind, status, origin, granted_disclosures, installed_at)
  select fi.firm_id, fa.app_id, 'builtin', 'active', 'migrated', null, fi.updated_at
    from public.firm_integrations fi
    join feature_apps fa on fa.feature = fi.feature
   where fi.enabled
  on conflict (firm_id, app_id) where status <> 'removed' do nothing
  returning id, firm_id, app_id
)
insert into public.app_consents (firm_id, app_id, installation_id, action, actor_type, actor_name)
select firm_id, app_id, id, 'grandfathered', 'system', 'Lumilex'
  from carried;
