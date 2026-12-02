-- ── Events and signed webhooks: the outbox, the endpoints, the deliveries ──
--
-- RFC 0001 (docs/rfcs/0001-implementation-spec.md, E2). Triggers on the work
-- tables (20261202_app_event_triggers.sql) call emit_app_event(), which writes
-- an app_events row only when some active installation of that firm consented
-- to the event type (app_installations.event_types, born in
-- 20261201_api_tokens.sql). A firm without a subscriber writes nothing.
--
-- Each new event fans out, by trigger, into one webhook_deliveries row per
-- active endpoint of the same firm whose installation is active and still
-- consents to the type. The per-minute cron (/api/cron/app-webhooks) claims
-- due deliveries per firm, re-checks that the app may read the record as its
-- own service account, signs (Standard Webhooks) and sends. The pull feed
-- (/api/v1/events) reads the same outbox.
--
-- All three tables are tenant tables, deny-by-default: RLS on, no policy,
-- nothing granted to anon or authenticated. Children hang off their parents
-- through composite (firm_id, …) foreign keys, so an endpoint cannot hang off
-- another firm's installation and a delivery cannot pair one firm's event
-- with another firm's endpoint.
--
-- A bulk rewrite of a work table starts with SET LOCAL lumilex.skip_events =
-- 'on', beside lumilex.skip_activity, or every row it touches is announced.

create table if not exists public.app_events (
  id bigint generated always as identity primary key,
  firm_id uuid not null references public.firms(id) on delete cascade,
  event_id uuid not null default gen_random_uuid() unique,
  type text not null check (type ~ '^[a-z_]+(\.[a-z_]+)*$' and length(type) <= 64),
  resource_type text not null check (length(resource_type) <= 40),
  resource_id text not null check (length(resource_id) <= 200),
  matter_id text,
  -- The record this one belongs to, where it has one: a payment's invoice.
  parent_id text check (length(parent_id) <= 200),
  changed jsonb not null default '{}'::jsonb,
  actor_type text not null default 'system' check (actor_type in ('human', 'app', 'agent', 'system')),
  occurred_at timestamptz not null default now()
);
create unique index if not exists app_events_firm_id_id on public.app_events (firm_id, id);
create index if not exists app_events_firm_occurred on public.app_events (firm_id, occurred_at);

create table if not exists public.webhook_endpoints (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references public.firms(id) on delete cascade,
  installation_id uuid not null,
  -- https only, no userinfo, no port: checkOutboundUrl (lib/apps/outbound-url.ts)
  -- holds the rest (a consented host, never an IP literal or the instance's own).
  url text not null check (url ~ '^https://[^/@:?#]+(/|$)' and length(url) <= 2000),
  -- sealSecretBag({ current, previous?, previousUntil? }) (lib/firm/secrets.ts).
  secret_enc text not null,
  events text[] not null check (cardinality(events) between 1 and 32),
  description text not null default '' check (length(description) <= 200),
  active boolean not null default true,
  disabled_reason text check (length(disabled_reason) <= 300),
  -- Failed sending runs in a row, and when the first of them was: the
  -- switch-off rule (lib/webhooks/backoff.ts) counts from the start of the
  -- failing, never from the last success, so a quiet endpoint is not switched
  -- off on its first failure. A test ping counts toward neither.
  consecutive_failures int not null default 0,
  failing_since timestamptz,
  last_success_at timestamptz,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint webhook_endpoints_installation_fkey
    foreign key (firm_id, installation_id) references public.app_installations (firm_id, id)
);
alter table public.webhook_endpoints add column if not exists failing_since timestamptz;
create unique index if not exists webhook_endpoints_firm_id_id on public.webhook_endpoints (firm_id, id);
create index if not exists webhook_endpoints_installation on public.webhook_endpoints (firm_id, installation_id);

create table if not exists public.webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references public.firms(id) on delete cascade,
  endpoint_id uuid not null,
  event_row_id bigint not null,
  status text not null default 'pending'
    check (status in ('pending', 'delivering', 'succeeded', 'failed', 'filtered', 'dead', 'blocked_target')),
  attempt int not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_status_code int,
  last_error text check (length(last_error) <= 500),
  last_attempt_at timestamptz,
  response_ms int,
  created_at timestamptz not null default now(),
  constraint webhook_deliveries_once unique (endpoint_id, event_row_id),
  constraint webhook_deliveries_endpoint_fkey
    foreign key (firm_id, endpoint_id) references public.webhook_endpoints (firm_id, id) on delete cascade,
  constraint webhook_deliveries_event_fkey
    foreign key (firm_id, event_row_id) references public.app_events (firm_id, id) on delete cascade
);
create unique index if not exists webhook_deliveries_firm_id_id on public.webhook_deliveries (firm_id, id);
create index if not exists webhook_deliveries_due on public.webhook_deliveries (firm_id, next_attempt_at)
  where status in ('pending', 'failed', 'delivering');
create index if not exists webhook_deliveries_endpoint on public.webhook_deliveries (firm_id, endpoint_id, created_at desc);

alter table public.app_events enable row level security;
alter table public.webhook_endpoints enable row level security;
alter table public.webhook_deliveries enable row level security;
revoke all on table public.app_events from anon, authenticated;
revoke all on table public.webhook_endpoints from anon, authenticated;
revoke all on table public.webhook_deliveries from anon, authenticated;

drop trigger if exists webhook_endpoints_touch on public.webhook_endpoints;
create trigger webhook_endpoints_touch before update on public.webhook_endpoints
  for each row execute function public.touch_updated_at();

-- ── emit_app_event ──────────────────────────────────────────────────────
--
-- The one writer of app_events from a trigger. SECURITY DEFINER because the
-- triggers fire under whoever wrote the row (a staff JWT, a service account),
-- and nobody but the service role may write the outbox. It returns without
-- writing when the session asked for silence, or when no active installation
-- of the firm consented to this type — the cost of an event nobody wants is
-- one indexed lookup.
--
-- The actor is a kind, never a person: an app, a person, or the system (a
-- cron or a service-role script).
create or replace function public.emit_app_event(
  p_firm_id uuid,
  p_type text,
  p_resource_type text,
  p_resource_id text,
  p_matter_id text,
  p_changed jsonb,
  p_parent_id text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_person text;
  v_actor text;
begin
  if coalesce(current_setting('lumilex.skip_events', true), '') = 'on' then
    return;
  end if;
  if p_firm_id is null or p_resource_id is null then
    return;
  end if;
  if not exists (
    select 1 from public.app_installations ai
     where ai.firm_id = p_firm_id and ai.status = 'active' and p_type = any (ai.event_types)
  ) then
    return;
  end if;

  v_person := public.current_person_id();
  v_actor := case
    when v_person like 'svc-%' then 'app'
    when v_person is not null then 'human'
    else 'system'
  end;

  insert into public.app_events (firm_id, type, resource_type, resource_id, matter_id, parent_id, changed, actor_type)
  values (p_firm_id, p_type, p_resource_type, p_resource_id, p_matter_id, p_parent_id, coalesce(p_changed, '{}'::jsonb), v_actor);
end;
$$;
revoke execute on function public.emit_app_event(uuid, text, text, text, text, jsonb, text)
  from public, anon, authenticated, service_role;

-- ── app_events_enqueue ──────────────────────────────────────────────────
--
-- One delivery per active endpoint of the same firm that asked for the type,
-- whose installation is active and still consents to it. A ping (the test
-- button) is enqueued by its route for one endpoint, never here.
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

drop trigger if exists app_events_enqueue on public.app_events;
create trigger app_events_enqueue after insert on public.app_events
  for each row execute function public.app_events_enqueue();

-- ── claim_webhook_deliveries ────────────────────────────────────────────
--
-- The cron's claim: up to p_limit of one firm's due deliveries, locked with
-- SKIP LOCKED so two overlapping runs never send the same one, marked
-- `delivering` with the attempt counted. A delivery left `delivering` for five
-- minutes (a run that died mid-send) is due again. Only deliveries of an
-- endpoint that is on, of an installation that is active: a switched-off
-- endpoint keeps its queue, untouched, until it is switched back on.
create or replace function public.claim_webhook_deliveries(p_firm_id uuid, p_limit int)
returns table (id uuid, endpoint_id uuid, event_row_id bigint, attempt int)
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return query
  with due as (
    select d.id
      from public.webhook_deliveries d
      join public.webhook_endpoints e on e.firm_id = d.firm_id and e.id = d.endpoint_id and e.active
      join public.app_installations ai on ai.firm_id = e.firm_id and ai.id = e.installation_id and ai.status = 'active'
     where d.firm_id = p_firm_id
       and (
         (d.status in ('pending', 'failed') and d.next_attempt_at <= now())
         or (d.status = 'delivering' and d.last_attempt_at < now() - interval '5 minutes')
       )
     order by d.next_attempt_at
     limit greatest(1, least(coalesce(p_limit, 50), 200))
     for update of d skip locked
  )
  update public.webhook_deliveries d
     set status = 'delivering', attempt = d.attempt + 1, last_attempt_at = now()
    from due
   where d.id = due.id
  returning d.id, d.endpoint_id, d.event_row_id, d.attempt;
end;
$$;
revoke execute on function public.claim_webhook_deliveries(uuid, int) from public, anon, authenticated;
grant execute on function public.claim_webhook_deliveries(uuid, int) to service_role;

-- ── record_webhook_run ──────────────────────────────────────────────────
--
-- One sending run's result for one endpoint, counted in the row itself so
-- two runs at once (the cron and a test, or two overlapping crons) never
-- overwrite each other's count. A run with any success clears the failing; a
-- run with only failures adds one, and starts the clock when it is the first.
-- Answers with the endpoint as it now stands, for the switch-off decision.
create or replace function public.record_webhook_run(p_firm_id uuid, p_endpoint_id uuid, p_succeeded boolean)
returns table (consecutive_failures int, failing_since timestamptz, active boolean)
language sql
security invoker
set search_path = ''
as $$
  update public.webhook_endpoints e
     set consecutive_failures = case when p_succeeded then 0 else e.consecutive_failures + 1 end,
         failing_since = case when p_succeeded then null else coalesce(e.failing_since, now()) end,
         last_success_at = case when p_succeeded then now() else e.last_success_at end
   where e.firm_id = p_firm_id and e.id = p_endpoint_id
  returning e.consecutive_failures, e.failing_since, e.active
$$;
revoke execute on function public.record_webhook_run(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.record_webhook_run(uuid, uuid, boolean) to service_role;

-- ── What the probe reads to prove the functions above are closed ────────
--
-- Trigger functions are not in PostgREST's schema cache, so a call through
-- /rest/v1/rpc answers "not found" whatever the grant — which proves nothing.
-- This reads the grant itself: for every event function, whether anon,
-- authenticated or service_role may execute it. scripts/rls-probe.ts requires
-- `false` everywhere but the service role's own three: claiming deliveries,
-- recording a run, and the skip_events probe below.
create or replace function public.app_event_function_grants()
returns table (function_name text, role_name text, can_execute boolean)
language sql
stable
security invoker
set search_path = ''
as $$
  select p.proname::text, r.rolname::text, pg_catalog.has_function_privilege(r.oid, p.oid, 'EXECUTE')
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
    cross join pg_catalog.pg_roles r
   where (p.proname in ('emit_app_event', 'claim_webhook_deliveries', 'record_webhook_run', 'app_event_skip_probe')
          or p.proname like 'app\_events\_%')
     and r.rolname in ('anon', 'authenticated', 'service_role')
$$;
revoke execute on function public.app_event_function_grants() from public, anon, authenticated;
grant execute on function public.app_event_function_grants() to service_role;

-- ── app_event_skip_probe ────────────────────────────────────────────────
--
-- What scripts/rls-probe.ts calls to prove lumilex.skip_events silences the
-- outbox. It inserts a task on one of the firm's matters twice — once with the
-- flag on, once with it off as the control — counts the events each wrote,
-- and rolls both back: each insert is its own subtransaction ended by a raise
-- this function catches, so nothing survives either way. The firm must have
-- an installation consenting to task.created, or the control writes nothing
-- too and the probe fails rather than passing on silence it did not cause.
create or replace function public.app_event_skip_probe(p_firm_id uuid, p_matter_id text)
returns table (with_flag int, without_flag int)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id text;
  v_with int := -1;
  v_without int := -1;
begin
  begin
    perform pg_catalog.set_config('lumilex.skip_events', 'on', true);
    v_id := 'task-skipprobe-' || gen_random_uuid()::text;
    insert into public.tasks (notion_id, name, matter_id, firm_id) values (v_id, 'skip_events probe', p_matter_id, p_firm_id);
    select count(*)::int into v_with from public.app_events where firm_id = p_firm_id and resource_id = v_id;
    raise exception 'app_event_skip_probe rollback' using errcode = 'LX001';
  exception when sqlstate 'LX001' then
    null;
  end;
  begin
    perform pg_catalog.set_config('lumilex.skip_events', 'off', true);
    v_id := 'task-skipprobe-' || gen_random_uuid()::text;
    insert into public.tasks (notion_id, name, matter_id, firm_id) values (v_id, 'skip_events probe control', p_matter_id, p_firm_id);
    select count(*)::int into v_without from public.app_events where firm_id = p_firm_id and resource_id = v_id;
    raise exception 'app_event_skip_probe rollback' using errcode = 'LX001';
  exception when sqlstate 'LX001' then
    null;
  end;
  return query select v_with, v_without;
end;
$$;
revoke execute on function public.app_event_skip_probe(uuid, text) from public, anon, authenticated;
grant execute on function public.app_event_skip_probe(uuid, text) to service_role;
