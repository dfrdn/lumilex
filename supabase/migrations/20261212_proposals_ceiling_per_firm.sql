-- ── The suggestions ceiling, per firm ──────────────────────────────────
--
-- RFC 0001 section L (docs/rfcs/0001-implementation-spec.md, L2). An app's
-- agents may file at most so many suggestions a Manila day per installation.
-- The ceiling was the trigger's argument (200) for every firm; it is now
-- `firms.settings.agents.proposalsPerDay` of the firm the suggestion is filed
-- in, an integer from 1 to 5000 edited on /platform (lib/firm/limits.ts holds
-- the schema the editor and the loader share). Absent, or anything that is
-- not such an integer, falls back to the trigger's argument, which stays 200.
--
-- Everything else is as 20261206_agent_apps.sql made it: counted in the
-- insert's own transaction under a per-installation advisory lock, refused
-- with PT429, which fileProposal turns into 429 `rate_limited`. The firm row
-- is read as the inserting role; only the service role inserts suggestions
-- (there is no authed write policy on agent_proposals).

create or replace function public.agent_proposals_daily_cap()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_limit integer := coalesce(tg_argv[0], '200')::integer;
  v_setting jsonb;
  v_number numeric;
  v_day_start timestamptz := date_trunc('day', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila';
  v_count integer;
begin
  if new.installation_id is null or new.firm_id is null then
    return new;
  end if;

  select f.settings -> 'agents' -> 'proposalsPerDay' into v_setting
    from public.firms f
   where f.id = new.firm_id;
  if jsonb_typeof(v_setting) = 'number' then
    v_number := (v_setting #>> '{}')::numeric;
    if v_number between 1 and 5000 and v_number = trunc(v_number) then
      v_limit := v_number::integer;
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('agent_proposals_cap:' || new.installation_id::text, 0));
  select count(*) into v_count
    from public.agent_proposals p
   where p.firm_id = new.firm_id
     and p.installation_id = new.installation_id
     and p.created_at >= v_day_start;
  if v_count >= v_limit then
    raise exception 'agent_proposals: % suggestions today is this app''s ceiling', v_limit using errcode = 'PT429';
  end if;
  return new;
end;
$$;
revoke execute on function public.agent_proposals_daily_cap() from public, anon, authenticated, service_role;

drop trigger if exists agent_proposals_daily_cap on public.agent_proposals;
create trigger agent_proposals_daily_cap
  before insert on public.agent_proposals
  for each row execute function public.agent_proposals_daily_cap('200');
