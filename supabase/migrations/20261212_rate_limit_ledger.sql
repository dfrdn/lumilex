-- ── Rate limits that hold across processes and instances ──────────────
--
-- RFC 0001 section L (docs/rfcs/0001-implementation-spec.md, L2). The OAuth
-- token endpoint's per-installation limit, the manifest validator's and the
-- panel context route's were counted in each server process's memory
-- (lib/rate-limit.ts), so two instances — or one cold start — each gave a
-- caller a whole budget of its own. They now count here, one row per firm,
-- bucket and window, through consume_rate_limit() (lib/rate-limit-shared.ts).
-- A limit that is checked before the firm is known (per IP) stays in memory:
-- this ledger is a tenant table and every row names its firm.
--
-- consume_rate_limit() is one upsert that increments and returns the count it
-- left, so two callers racing for the last hit are ordered by the row lock and
-- exactly one of them gets it; there is no read-then-write window. A refusal
-- is a row with `allowed = false`, never an exception. A refused call still
-- counts: a caller hammering past the limit stays refused until the window
-- ends. Windows are fixed and aligned to the epoch (a 60-second window starts
-- on the minute), so every instance computes the same window_start.
--
-- Deny-by-default: RLS on with no policy, nothing granted to anon or
-- authenticated, the function executable by service_role only. Rows older
-- than a day are pruned by the webhooks cron (pruneAppTables,
-- lib/webhooks/deliver.ts).

create table if not exists public.rate_limit_ledger (
  firm_id uuid not null references public.firms(id) on delete cascade,
  bucket text not null check (length(bucket) between 1 and 200),
  window_start timestamptz not null,
  hits integer not null default 0 check (hits >= 0),
  primary key (firm_id, bucket, window_start)
);
create index if not exists rate_limit_ledger_firm_window on public.rate_limit_ledger (firm_id, window_start);

alter table public.rate_limit_ledger enable row level security;
revoke all on table public.rate_limit_ledger from anon, authenticated;

create or replace function public.consume_rate_limit(
  p_firm_id uuid,
  p_bucket text,
  p_limit integer,
  p_window_seconds integer
)
returns table (allowed boolean, remaining integer, reset_at timestamptz)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_window timestamptz;
  v_hits integer;
begin
  if p_firm_id is null or p_bucket is null then
    raise exception 'consume_rate_limit: a firm and a bucket are required' using errcode = '22004';
  end if;
  if p_limit is null or p_limit < 1 or p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'consume_rate_limit: a limit of at least 1 and a window of 1 to 86400 seconds' using errcode = '22023';
  end if;

  v_window := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);

  insert into public.rate_limit_ledger as l (firm_id, bucket, window_start, hits)
  values (p_firm_id, p_bucket, v_window, 1)
  on conflict (firm_id, bucket, window_start)
  do update set hits = l.hits + 1
  returning l.hits into v_hits;

  return query select
    v_hits <= p_limit,
    greatest(p_limit - v_hits, 0),
    v_window + make_interval(secs => p_window_seconds);
end;
$$;
revoke execute on function public.consume_rate_limit(uuid, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.consume_rate_limit(uuid, text, integer, integer) to service_role;
