-- ── API keys, the principal session cache, and the token resolver ──────
--
-- RFC 0001 (docs/rfcs/0001-implementation-spec.md, D2 and 0.4). A firm's own
-- developers call /api/v1 with an `lmx_key_…` token. Only its sha256 is
-- stored: 256 random bits need no slow hash, and a pepper tied to
-- INTEGRATION_CREDS_KEY would invalidate every key on rotation. The raw key
-- is shown once, when it is made.
--
-- The hash index is global because resolution carries no firm: the token is
-- the only thing the caller brings (the calendar-feed precedent).
-- resolve_app_token() reads it once, unscoped, and everything after runs on
-- the firm's scoped client.
--
-- All three tables are tenant tables, deny-by-default.

create table if not exists public.api_tokens (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references public.firms(id) on delete cascade,
  installation_id uuid not null,
  principal_id text not null,
  kind text not null check (kind in ('api_key', 'access', 'refresh', 'auth_code')),
  -- sha256 of the raw token, lowercase hex. Text rather than bytea so the
  -- firm_id refusal sweep (20260825) can fill it like any other column.
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  token_prefix text not null check (length(token_prefix) <= 32),
  scopes text[] not null,
  name text check (length(name) <= 80),
  family_id uuid,
  meta jsonb not null default '{}'::jsonb,
  created_by text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_used_at timestamptz,
  last_used_ip text,
  used_at timestamptz,
  revoked_at timestamptz,
  revoked_by text,
  revoked_reason text,
  constraint api_tokens_expiry_capped check (expires_at <= created_at + interval '366 days'),
  constraint api_tokens_expiry_after_creation check (expires_at > created_at),
  constraint api_tokens_installation_fkey
    foreign key (firm_id, installation_id) references public.app_installations (firm_id, id),
  constraint api_tokens_principal_fkey
    foreign key (firm_id, principal_id) references public.service_accounts (firm_id, id)
);
create unique index if not exists api_tokens_hash on public.api_tokens (token_hash);
create unique index if not exists api_tokens_firm_id_id on public.api_tokens (firm_id, id);
create index if not exists api_tokens_installation on public.api_tokens (firm_id, installation_id, created_at desc);

-- The principal's GoTrue session, sealed with INTEGRATION_CREDS_KEY
-- (lib/firm/secrets.ts). Never returned to an app; see
-- lib/api/v1/principal-session.ts, the only module that opens it.
create table if not exists public.principal_sessions (
  firm_id uuid not null references public.firms(id) on delete cascade,
  principal_id text not null,
  session_enc text not null,
  expires_at timestamptz not null,
  updated_at timestamptz not null default now(),
  primary key (firm_id, principal_id),
  constraint principal_sessions_principal_fkey
    foreign key (firm_id, principal_id) references public.service_accounts (firm_id, id) on delete cascade
);

alter table public.api_tokens enable row level security;
alter table public.principal_sessions enable row level security;
revoke all on table public.api_tokens from anon, authenticated;
revoke all on table public.principal_sessions from anon, authenticated;

-- ── The resolver ────────────────────────────────────────────────────────
--
-- One round trip from a token hash to everything withApi needs to decide:
-- the token, its installation (status, grant, app), its principal, and
-- whether the operator has blocked the app — or the developer API it rides
-- on. Returns no row for an unknown hash. SECURITY DEFINER because nothing
-- may read api_tokens unscoped but this; executable by service_role alone.
drop function if exists public.resolve_app_token(text);
create function public.resolve_app_token(p_hash text)
returns table (
  token_id uuid,
  firm_id uuid,
  kind text,
  token_prefix text,
  scopes text[],
  expires_at timestamptz,
  revoked_at timestamptz,
  installation_id uuid,
  installation_status text,
  app_id text,
  granted_scopes text[],
  principal_id text,
  principal_active boolean,
  principal_auth_user_id uuid,
  principal_name text,
  principal_kind text,
  principal_role text,
  blocked boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select t.id, t.firm_id, t.kind, t.token_prefix, t.scopes, t.expires_at, t.revoked_at,
         ai.id, ai.status, ai.app_id, ai.granted_scopes,
         sa.id, sa.active, sa.auth_user_id, sa.name, sa.kind, sa.role,
         exists (
           select 1 from public.platform_app_policy p
            where p.blocked and p.app_id in (ai.app_id, 'developer-api')
         )
    from public.api_tokens t
    join public.app_installations ai on ai.firm_id = t.firm_id and ai.id = t.installation_id
    join public.service_accounts sa on sa.firm_id = t.firm_id and sa.id = t.principal_id
   where t.token_hash = p_hash
   limit 1
$$;
revoke execute on function public.resolve_app_token(text) from public, anon, authenticated;
grant execute on function public.resolve_app_token(text) to service_role;

-- ── apply_app_change learns internal apps ───────────────────────────────
--
-- Same function, same single writer (20261128_app_installations.sql). Two
-- additions:
--
--   * p_install may carry `granted_scopes`, `webhook_hosts` and
--     `event_types`; install, approve, re-consent and narrow write them.
--   * a `narrow` effect: an installation's grant shrinks (scopes, hosts or
--     events removed) without a new consent being needed. Like uninstall it
--     is always allowed, so nothing about it may widen: it keeps only what the
--     locked row already grants, whatever the caller sends.
--   * p_expected may carry `grant` ({granted_scopes, webhook_hosts,
--     event_types}), the grant the caller computed its change from. A row
--     that no longer holds exactly that grant is PT409, so two people editing
--     an app at once cannot write a list made from the other's stale read.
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
  v_scopes text[] := case when p_install ? 'granted_scopes'
    then array(select jsonb_array_elements_text(p_install->'granted_scopes')) end;
  v_hosts text[] := case when p_install ? 'webhook_hosts'
    then array(select jsonb_array_elements_text(p_install->'webhook_hosts')) end;
  v_events text[] := case when p_install ? 'event_types'
    then array(select jsonb_array_elements_text(p_install->'event_types')) end;
  v_grant jsonb := p_expected->'grant';
begin
  if p_firm_id is null then
    raise exception 'apply_app_change: a firm is required' using errcode = '22004';
  end if;
  if p_effect is null or p_effect not in (
    'install', 'reconsent', 'request', 'approve', 'decline', 'withdraw', 'uninstall', 'grant_disclosure', 'narrow'
  ) then
    raise exception 'apply_app_change: unknown effect %', p_effect using errcode = '22023';
  end if;
  if coalesce(array_length(p_app_ids, 1), 0) = 0 then
    raise exception 'apply_app_change: no app named' using errcode = '22023';
  end if;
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
    if v_expected_request is not null and v_request.status <> v_expected_request then
      raise exception 'apply_app_change: the request is %', v_request.status using errcode = 'PT409';
    end if;
  end if;

  -- 2. Every app in the unit is still in the state the caller saw.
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

  -- 2b. And still holds the grant the caller computed its change from.
  if v_grant is not null then
    foreach v_app in array p_app_ids loop
      if not exists (
        select 1 from public.app_installations i
         where i.firm_id = p_firm_id and i.app_id = v_app and i.status <> 'removed'
           and (not v_grant ? 'granted_scopes' or (
             i.granted_scopes @> array(select jsonb_array_elements_text(v_grant->'granted_scopes'))
             and i.granted_scopes <@ array(select jsonb_array_elements_text(v_grant->'granted_scopes'))))
           and (not v_grant ? 'webhook_hosts' or (
             i.webhook_hosts @> array(select jsonb_array_elements_text(v_grant->'webhook_hosts'))
             and i.webhook_hosts <@ array(select jsonb_array_elements_text(v_grant->'webhook_hosts'))))
           and (not v_grant ? 'event_types' or (
             i.event_types @> array(select jsonb_array_elements_text(v_grant->'event_types'))
             and i.event_types <@ array(select jsonb_array_elements_text(v_grant->'event_types'))))
      ) then
        raise exception 'apply_app_change: the grant of % changed', v_app using errcode = 'PT409';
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
             granted_scopes = coalesce(v_scopes, granted_scopes),
             webhook_hosts = coalesce(v_hosts, webhook_hosts),
             event_types = coalesce(v_events, event_types),
             installed_by = p_install->>'installed_by',
             requested_by = p_install->>'requested_by',
             installed_at = now(),
             suspended_reason = null
       where firm_id = p_firm_id and app_id = v_app and status <> 'removed'
      returning id into v_installation_id;
      if v_installation_id is null then
        insert into public.app_installations (
          firm_id, app_id, kind, status, origin, app_version,
          granted_disclosures, granted_scopes, webhook_hosts, event_types, installed_by, requested_by
        ) values (
          p_firm_id, v_app, coalesce(p_install->>'kind', 'builtin'), 'active',
          coalesce(p_install->>'origin', 'consent'), coalesce(p_install->>'app_version', 'builtin'),
          p_install->'granted_disclosures', coalesce(v_scopes, '{}'), coalesce(v_hosts, '{}'),
          coalesce(v_events, '{}'), p_install->>'installed_by', p_install->>'requested_by'
        )
        returning id into v_installation_id;
      end if;
      v_first_installation := coalesce(v_first_installation, v_installation_id);
    end loop;
  elsif p_effect in ('reconsent', 'grant_disclosure', 'narrow') then
    foreach v_app in array p_app_ids loop
      v_installation_id := null;
      update public.app_installations
         set status = case when p_effect = 'narrow' then status else 'active' end,
             origin = case when p_effect = 'reconsent' then 'consent' else origin end,
             installed_by = case when p_effect = 'reconsent' then coalesce(v_actor, installed_by) else installed_by end,
             granted_disclosures = coalesce(p_install->'granted_disclosures', granted_disclosures),
             granted_scopes = case when p_effect = 'narrow'
               then array(select s from unnest(granted_scopes) with ordinality u(s, n)
                           where s = any (coalesce(v_scopes, granted_scopes)) order by n)
               else coalesce(v_scopes, granted_scopes) end,
             webhook_hosts = case when p_effect = 'narrow'
               then array(select h from unnest(webhook_hosts) with ordinality u(h, n)
                           where h = any (coalesce(v_hosts, webhook_hosts)) order by n)
               else coalesce(v_hosts, webhook_hosts) end,
             event_types = case when p_effect = 'narrow'
               then array(select e from unnest(event_types) with ordinality u(e, n)
                           where e = any (coalesce(v_events, event_types)) order by n)
               else coalesce(v_events, event_types) end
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

-- ── The developer API is a feature like any other ───────────────────────
--
-- `api_access` is registered for every firm, switched off, the way
-- 20260901_ai_feature_keys.sql registered the AI keys. Entitlement stays the
-- operator's (firms.settings.features) and the switch the firm's own install
-- of the Developer API app. A re-run never undoes either.
insert into public.firm_integrations (firm_id, feature, enabled, config)
select f.id, 'api_access', false, '{}'::jsonb from public.firms f
on conflict (firm_id, feature) do nothing;
