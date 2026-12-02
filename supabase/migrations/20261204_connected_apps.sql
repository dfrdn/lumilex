-- ── Connected apps: third-party software a partner installs by manifest ─
--
-- RFC 0001 (docs/rfcs/0001-implementation-spec.md, G2). An app outside this
-- repository describes itself in an HTTPS JSON manifest (lib/apps/
-- connected-manifest.ts). A partner installs it through the same consent and
-- the same single writer as every other app, from an authorization-code flow
-- the app starts (/oauth/authorize, PKCE S256, client authentication by
-- private_key_jwt against the keys pinned here at consent). Its tokens act as
-- the installation's service account, or, per person, as a delegate that
-- person granted for themselves.
--
-- Everything here is a tenant table or a column on one, deny-by-default.

-- ── The installation pins what was consented to ─────────────────────────
--
-- `manifest` is the manifest as approved and `manifest_sha256` its digest;
-- `client_jwks` the keys the token endpoint verifies client assertions with;
-- `redirect_uris` the exact addresses a code may be sent to. When the app
-- publishes a manifest that reaches further, the refresh cron keeps it in
-- `pending_manifest` and the grant stays as approved until a partner approves
-- again: the row stays `active`, so tokens keep working within the old grant
-- and the identity helpers keep resolving its accounts. That the app needs
-- re-consent is read from `pending_manifest`, as a built-in's is computed from
-- its manifest rather than stored.
alter table public.app_installations add column if not exists manifest jsonb;
alter table public.app_installations add column if not exists manifest_url text
  constraint app_installations_manifest_url_https check (manifest_url ~ '^https://' and length(manifest_url) <= 2000);
alter table public.app_installations add column if not exists manifest_sha256 text
  constraint app_installations_manifest_sha256_hex check (manifest_sha256 ~ '^[0-9a-f]{64}$');
alter table public.app_installations add column if not exists client_jwks jsonb;
alter table public.app_installations add column if not exists redirect_uris text[] not null default '{}';
alter table public.app_installations add column if not exists panel_hosts text[] not null default '{}';
alter table public.app_installations add column if not exists principal_mode text
  constraint app_installations_principal_mode_check check (principal_mode in ('service', 'delegate', 'both'));
alter table public.app_installations add column if not exists pending_manifest jsonb;
alter table public.app_installations add column if not exists pending_manifest_sha256 text;
alter table public.app_installations add column if not exists last_manifest_check_at timestamptz;
alter table public.app_installations add column if not exists manifest_failures integer not null default 0;
alter table public.app_installations add column if not exists manifest_failing_since timestamptz;
alter table public.app_installations add column if not exists manifest_failure_notified_at timestamptz;

-- An admin's request carries the manifest the admin read. No OAuth parameter
-- is kept: the admin's `state` belongs to the admin's browser, so once a
-- partner approves, the app starts authorization again.
alter table public.app_install_requests add column if not exists manifest jsonb;
alter table public.app_install_requests add column if not exists manifest_url text
  constraint app_install_requests_manifest_url_https check (manifest_url ~ '^https://' and length(manifest_url) <= 2000);
alter table public.app_install_requests add column if not exists manifest_sha256 text;

-- A person's own grant to a connected app (a delegate) is a consent too.
alter table public.app_consents drop constraint if exists app_consents_action_check;
alter table public.app_consents add constraint app_consents_action_check check (action in (
  'request', 'approve', 'install', 'reconsent', 'grant_disclosure', 'decline',
  'withdraw', 'uninstall', 'narrow', 'grandfathered', 'provisioned', 'suspend', 'unsuspend',
  'user_grant', 'user_revoke'
));

-- A person may grant an app again after revoking it: the old delegate stays,
-- inactive, beside the new one.
drop index if exists public.service_accounts_delegate;
create unique index if not exists service_accounts_delegate_live
  on public.service_accounts (installation_id, acts_as_person_id) where kind = 'delegate' and active;

create index if not exists api_tokens_family on public.api_tokens (firm_id, family_id) where family_id is not null;

-- ── Client assertions are single use ────────────────────────────────────
--
-- Every `private_key_jwt` assertion names a jti; the token endpoint inserts it
-- here before it acts, and a conflict is `invalid_client`, so a captured
-- assertion cannot be replayed within its five minutes. Phase 2b's panel
-- contexts use the same table (`kind = 'context'`). Pruned by the webhooks
-- cron after expiry.
create table if not exists public.oauth_assertion_jtis (
  firm_id uuid not null references public.firms(id) on delete cascade,
  installation_id uuid not null,
  jti text not null check (length(jti) between 1 and 128),
  kind text not null check (kind in ('client', 'context')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (firm_id, installation_id, jti),
  constraint oauth_assertion_jtis_installation_fkey
    foreign key (firm_id, installation_id) references public.app_installations (firm_id, id) on delete cascade
);
create index if not exists oauth_assertion_jtis_expiry on public.oauth_assertion_jtis (firm_id, expires_at);

alter table public.oauth_assertion_jtis enable row level security;
revoke all on table public.oauth_assertion_jtis from anon, authenticated;

-- ── The resolver learns OAuth tokens ────────────────────────────────────
--
-- The token endpoint resolves a code or a refresh token the same way withApi
-- resolves a key: one round trip from a hash, unscoped, and everything after
-- on the firm's scoped client. It now also returns the installation's kind
-- (a connected app rides on `connected-apps`, an internal one on
-- `developer-api`, and blocking either stops its apps), whether the token was
-- spent, its family and its metadata (a code's PKCE challenge and redirect),
-- whom the installation may act as (`principal_mode`: a token whose account
-- is of a kind the approved manifest no longer offers is refused), and the
-- scopes of a manifest waiting for re-consent, so a call that needs one of
-- them is told where to approve it rather than that the key lacks it.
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
  used_at timestamptz,
  family_id uuid,
  meta jsonb,
  installation_id uuid,
  installation_status text,
  installation_kind text,
  app_id text,
  granted_scopes text[],
  principal_id text,
  principal_active boolean,
  principal_auth_user_id uuid,
  principal_name text,
  principal_kind text,
  principal_role text,
  blocked boolean,
  principal_mode text,
  pending_scopes text[]
)
language sql
stable
security definer
set search_path = ''
as $$
  select t.id, t.firm_id, t.kind, t.token_prefix, t.scopes, t.expires_at, t.revoked_at,
         t.used_at, t.family_id, t.meta,
         ai.id, ai.status, ai.kind, ai.app_id, ai.granted_scopes,
         sa.id, sa.active, sa.auth_user_id, sa.name, sa.kind, sa.role,
         exists (
           select 1 from public.platform_app_policy p
            where p.blocked and p.app_id in (
              ai.app_id, case when ai.kind = 'connected' then 'connected-apps' else 'developer-api' end
            )
         ),
         ai.principal_mode,
         case when ai.pending_manifest is not null then array(
           select s->>'scope' from jsonb_array_elements(coalesce(ai.pending_manifest->'scopes', '[]'::jsonb)) s
         ) end
    from public.api_tokens t
    join public.app_installations ai on ai.firm_id = t.firm_id and ai.id = t.installation_id
    join public.service_accounts sa on sa.firm_id = t.firm_id and sa.id = t.principal_id
   where t.token_hash = p_hash
   limit 1
$$;
revoke execute on function public.resolve_app_token(text) from public, anon, authenticated;
grant execute on function public.resolve_app_token(text) to service_role;

-- ── Spending a code or a refresh token, and revoking its family ─────────
--
-- One lock per family (a transaction-scoped advisory lock on its id) orders
-- every spend and every reuse revocation of that family. The spend and the new
-- pair are one transaction, so a second use of the same code or refresh
-- token, arriving at the same moment, waits for it and then revokes the
-- family with the pair in it: the winner's tokens can never be inserted after
-- the revocation that should have taken them. The new pair takes its
-- installation, principal and family from the spent row, never from the
-- caller.
create or replace function public.exchange_oauth_token(p_firm_id uuid, p_token_id uuid, p_tokens jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_family uuid;
  v_spent public.api_tokens%rowtype;
  v_revoked int;
begin
  select family_id into v_family from public.api_tokens where firm_id = p_firm_id and id = p_token_id;
  if v_family is null then
    raise exception 'exchange_oauth_token: no such token in a family' using errcode = 'P0002';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('oauth_family:' || v_family::text, 0));

  update public.api_tokens set used_at = now()
   where firm_id = p_firm_id and id = p_token_id and used_at is null and revoked_at is null
  returning * into v_spent;
  if v_spent.id is null then
    update public.api_tokens
       set revoked_at = now(), revoked_by = 'system', revoked_reason = 'reuse_detected'
     where firm_id = p_firm_id and family_id = v_family and revoked_at is null;
    get diagnostics v_revoked = row_count;
    return jsonb_build_object('spent', false, 'revoked', v_revoked);
  end if;

  insert into public.api_tokens (
    firm_id, installation_id, principal_id, kind, token_hash, token_prefix, scopes, family_id, created_by, expires_at
  )
  select p_firm_id, v_spent.installation_id, v_spent.principal_id, x->>'kind', x->>'token_hash', x->>'token_prefix',
         array(select jsonb_array_elements_text(x->'scopes')), v_family, x->>'created_by', (x->>'expires_at')::timestamptz
    from jsonb_array_elements(p_tokens) x
   where x->>'kind' in ('access', 'refresh');
  return jsonb_build_object('spent', true, 'revoked', 0);
end;
$$;
revoke execute on function public.exchange_oauth_token(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.exchange_oauth_token(uuid, uuid, jsonb) to service_role;

create or replace function public.revoke_oauth_family(p_firm_id uuid, p_family_id uuid, p_reason text)
returns int
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_revoked int;
begin
  perform pg_advisory_xact_lock(hashtextextended('oauth_family:' || p_family_id::text, 0));
  update public.api_tokens
     set revoked_at = now(), revoked_by = 'system', revoked_reason = p_reason
   where firm_id = p_firm_id and family_id = p_family_id and revoked_at is null;
  get diagnostics v_revoked = row_count;
  return v_revoked;
end;
$$;
revoke execute on function public.revoke_oauth_family(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.revoke_oauth_family(uuid, uuid, text) to service_role;

-- ── Lifecycle events go to the app they concern ─────────────────────────
--
-- An outbox row may name one installation. Fan-out then sends it to that
-- installation's endpoints that are on, whatever events they asked for, and
-- to no other: `app.reconsent_required` and `app.uninstalled` are about one
-- app, and no other app may learn of them. The pull feed lists only catalog
-- events, so it never shows one.
alter table public.app_events add column if not exists installation_id uuid;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'app_events_installation_fkey') then
    alter table public.app_events add constraint app_events_installation_fkey
      foreign key (firm_id, installation_id) references public.app_installations (firm_id, id) on delete cascade;
  end if;
end;
$$;

create or replace function public.app_events_enqueue()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.type = 'ping' then
    return null;
  end if;
  if new.installation_id is not null then
    insert into public.webhook_deliveries (firm_id, endpoint_id, event_row_id)
    select new.firm_id, e.id, new.id
      from public.webhook_endpoints e
     where e.firm_id = new.firm_id
       and e.installation_id = new.installation_id
       and e.active
    on conflict (endpoint_id, event_row_id) do nothing;
    return null;
  end if;
  insert into public.webhook_deliveries (firm_id, endpoint_id, event_row_id)
  select new.firm_id, e.id, new.id
    from public.webhook_endpoints e
    join public.app_installations ai on ai.firm_id = e.firm_id and ai.id = e.installation_id
   where e.firm_id = new.firm_id
     and e.active
     and new.type = any (e.events)
     and ai.status = 'active'
     and new.type = any (ai.event_types)
  on conflict (endpoint_id, event_row_id) do nothing;
  return null;
end;
$$;
revoke execute on function public.app_events_enqueue() from public, anon, authenticated, service_role;

-- ── apply_app_change learns connected apps ──────────────────────────────
--
-- Same function, same single writer. p_install may carry `connected`:
--   { manifest, manifest_url, manifest_sha256, client_jwks, redirect_uris,
--     panel_hosts, principal_mode }
-- Install, approve and re-consent write it whole and clear any pending
-- manifest. Narrow writes the new manifest but keeps only the redirect and
-- panel hosts the locked row already holds, as it does with scopes: nothing
-- that narrows may widen.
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
  v_connected jsonb := p_install->'connected';
  v_redirects text[] := case when p_install->'connected' ? 'redirect_uris'
    then array(select jsonb_array_elements_text(p_install->'connected'->'redirect_uris')) end;
  v_panels text[] := case when p_install->'connected' ? 'panel_hosts'
    then array(select jsonb_array_elements_text(p_install->'connected'->'panel_hosts')) end;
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
           and (not v_grant ? 'manifest_sha256' or i.manifest_sha256 is not distinct from v_grant->>'manifest_sha256')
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
             suspended_reason = null,
             manifest = coalesce(v_connected->'manifest', manifest),
             manifest_url = coalesce(v_connected->>'manifest_url', manifest_url),
             manifest_sha256 = coalesce(v_connected->>'manifest_sha256', manifest_sha256),
             client_jwks = coalesce(v_connected->'client_jwks', client_jwks),
             redirect_uris = coalesce(v_redirects, redirect_uris),
             panel_hosts = coalesce(v_panels, panel_hosts),
             principal_mode = coalesce(v_connected->>'principal_mode', principal_mode),
             pending_manifest = null,
             pending_manifest_sha256 = null
       where firm_id = p_firm_id and app_id = v_app and status <> 'removed'
      returning id into v_installation_id;
      if v_installation_id is null then
        insert into public.app_installations (
          firm_id, app_id, kind, status, origin, app_version,
          granted_disclosures, granted_scopes, webhook_hosts, event_types, installed_by, requested_by,
          manifest, manifest_url, manifest_sha256, client_jwks, redirect_uris, panel_hosts, principal_mode,
          last_manifest_check_at
        ) values (
          p_firm_id, v_app, coalesce(p_install->>'kind', 'builtin'), 'active',
          coalesce(p_install->>'origin', 'consent'), coalesce(p_install->>'app_version', 'builtin'),
          p_install->'granted_disclosures', coalesce(v_scopes, '{}'), coalesce(v_hosts, '{}'),
          coalesce(v_events, '{}'), p_install->>'installed_by', p_install->>'requested_by',
          v_connected->'manifest', v_connected->>'manifest_url', v_connected->>'manifest_sha256',
          v_connected->'client_jwks', coalesce(v_redirects, '{}'), coalesce(v_panels, '{}'),
          v_connected->>'principal_mode', case when v_connected is not null then now() end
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
             app_version = case when v_connected is not null then coalesce(p_install->>'app_version', app_version) else app_version end,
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
               else coalesce(v_events, event_types) end,
             manifest = coalesce(v_connected->'manifest', manifest),
             manifest_sha256 = coalesce(v_connected->>'manifest_sha256', manifest_sha256),
             client_jwks = coalesce(v_connected->'client_jwks', client_jwks),
             redirect_uris = case when p_effect = 'narrow'
               then array(select r from unnest(redirect_uris) with ordinality u(r, n)
                           where r = any (coalesce(v_redirects, redirect_uris)) order by n)
               else coalesce(v_redirects, redirect_uris) end,
             panel_hosts = case when p_effect = 'narrow'
               then array(select h from unnest(panel_hosts) with ordinality u(h, n)
                           where h = any (coalesce(v_panels, panel_hosts)) order by n)
               else coalesce(v_panels, panel_hosts) end,
             principal_mode = case when p_effect = 'narrow' then principal_mode
               else coalesce(v_connected->>'principal_mode', principal_mode) end,
             pending_manifest = case when v_connected is not null then null else pending_manifest end,
             pending_manifest_sha256 = case when v_connected is not null then null else pending_manifest_sha256 end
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
      firm_id, app_id, status, consent_hash, consent, note, requested_by,
      manifest, manifest_url, manifest_sha256
    ) values (
      p_firm_id, p_app_ids[1], 'pending', coalesce(p_consent->>'consent_hash', ''),
      coalesce(p_consent->'consent', '{}'::jsonb), coalesce(p_consent->>'note', ''), v_actor,
      v_connected->'manifest', v_connected->>'manifest_url', v_connected->>'manifest_sha256'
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

-- ── Connected apps are a feature like any other ─────────────────────────
--
-- `connected_apps` is registered for every firm, switched off. Entitlement is
-- the operator's (firms.settings.features); the switch is the firm's own
-- install of the Connected apps app. A re-run never undoes either.
insert into public.firm_integrations (firm_id, feature, enabled, config)
select f.id, 'connected_apps', false, '{}'::jsonb from public.firms f
on conflict (firm_id, feature) do nothing;
