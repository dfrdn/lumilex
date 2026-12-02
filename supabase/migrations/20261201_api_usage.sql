-- ── API rate limits, usage, and idempotent writes ─────────────────────
--
-- RFC 0001 (docs/rfcs/0001-implementation-spec.md, D2). The ledger shape of
-- ai_usage_hourly / consume_ai_call (20260930_ai_usage_hourly.sql), per
-- minute. The ceilings come from firms.settings.apiLimits, with defaults in
-- lib/firm/config.ts, edited on /platform.
--
-- One row per key per minute per route. consume_api_call() spends a call when
-- the key, the firm and (for a content route) the route are all under their
-- ceilings, and says how many remain and when the minute ends, which become
-- the RateLimit-* headers. note_api_error() counts the calls that failed, for
-- the usage chart. Rows older than 35 days are pruned by the events cron
-- (phase 1c), idempotency keys after 24 hours.
--
-- Both tables are tenant tables, deny-by-default: service_role through these
-- functions and getServiceDbForFirm only.

create table if not exists public.api_usage_minute (
  firm_id uuid not null references public.firms(id) on delete cascade,
  token_id uuid not null,
  minute timestamptz not null,
  route text not null check (length(route) <= 120),
  calls integer not null default 0 check (calls >= 0),
  errors integer not null default 0 check (errors >= 0),
  primary key (firm_id, token_id, minute, route)
);
create index if not exists api_usage_minute_firm_minute on public.api_usage_minute (firm_id, minute);

create table if not exists public.api_idempotency_keys (
  firm_id uuid not null references public.firms(id) on delete cascade,
  token_id uuid not null,
  key text not null check (length(key) between 1 and 200),
  request_sha256 text not null,
  status integer not null,
  body jsonb,
  created_at timestamptz not null default now(),
  primary key (firm_id, token_id, key)
);

alter table public.api_usage_minute enable row level security;
alter table public.api_idempotency_keys enable row level security;
revoke all on table public.api_usage_minute from anon, authenticated;
revoke all on table public.api_idempotency_keys from anon, authenticated;

-- Spend one call if the key, the firm and the route are under their
-- ceilings. A refusal leaves the counts where they were. The decision is
-- serialized per firm with a transaction-scoped advisory lock: without it, a
-- burst of concurrent calls would all read the same committed count and all
-- be allowed, and the per-firm sum spans rows no single row lock covers.
-- Under READ COMMITTED each statement after the lock sees every call that
-- finished before it. `p_per_route` is null except on content routes (file downloads), which
-- carry a tighter per-key ceiling of their own.
create or replace function public.consume_api_call(
  p_firm_id uuid,
  p_token_id uuid,
  p_route text,
  p_per_key integer,
  p_per_firm integer,
  p_per_route integer default null
)
returns table (allowed boolean, remaining integer, reset_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_minute timestamptz := date_trunc('minute', now());
  v_key_calls integer;
  v_firm_calls integer;
  v_route_calls integer;
  v_remaining integer;
begin
  if p_firm_id is null or p_token_id is null then
    raise exception 'consume_api_call: a firm and a token are required' using errcode = '22004';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('consume_api_call:' || p_firm_id::text, 0));

  select coalesce(sum(u.calls), 0) into v_key_calls
    from public.api_usage_minute u
   where u.firm_id = p_firm_id and u.token_id = p_token_id and u.minute = v_minute;
  select coalesce(sum(u.calls), 0) into v_firm_calls
    from public.api_usage_minute u
   where u.firm_id = p_firm_id and u.minute = v_minute;
  select coalesce(sum(u.calls), 0) into v_route_calls
    from public.api_usage_minute u
   where u.firm_id = p_firm_id and u.token_id = p_token_id and u.minute = v_minute and u.route = p_route;

  v_remaining := least(p_per_key - v_key_calls, p_per_firm - v_firm_calls);
  if p_per_route is not null then
    v_remaining := least(v_remaining, p_per_route - v_route_calls);
  end if;

  if v_remaining <= 0 then
    return query select false, 0, v_minute + interval '1 minute';
    return;
  end if;

  insert into public.api_usage_minute (firm_id, token_id, minute, route, calls)
  values (p_firm_id, p_token_id, v_minute, p_route, 1)
  on conflict (firm_id, token_id, minute, route)
  do update set calls = public.api_usage_minute.calls + 1;

  return query select true, v_remaining - 1, v_minute + interval '1 minute';
end;
$$;
revoke execute on function public.consume_api_call(uuid, uuid, text, integer, integer, integer)
  from public, anon, authenticated;
grant execute on function public.consume_api_call(uuid, uuid, text, integer, integer, integer) to service_role;

-- Count one failed call against the minute it was spent in.
create or replace function public.note_api_error(
  p_firm_id uuid,
  p_token_id uuid,
  p_route text,
  p_minute timestamptz
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.api_usage_minute (firm_id, token_id, minute, route, calls, errors)
  values (p_firm_id, p_token_id, date_trunc('minute', p_minute), p_route, 0, 1)
  on conflict (firm_id, token_id, minute, route)
  do update set errors = public.api_usage_minute.errors + 1
$$;
revoke execute on function public.note_api_error(uuid, uuid, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.note_api_error(uuid, uuid, text, timestamptz) to service_role;
