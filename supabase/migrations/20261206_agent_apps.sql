-- ── Agent apps: suggestions from connected apps, decided by a person ─────
--
-- RFC 0001 (docs/rfcs/0001-implementation-spec.md, I2). A connected app's
-- manifest may declare agents. Each files suggestions through
-- POST /api/v1/proposals, which runs under withAgentRun and fileProposal
-- (lib/agents/), and a person accepts or dismisses each one on
-- /dashboard/suggestions. Accepting runs as that person, on their own client,
-- so an approval never reaches further than they could directly.
--
-- Nothing here gives anyone a new way to write agent_proposals: fileProposal
-- inserts on the firm's scoped service client, and a decision updates the row
-- there only after the person's own client has read it.

-- ── No authed write on agent_proposals ──────────────────────────────────
--
-- `agent_proposals_matter_write` (recreated with the firm conjunct by
-- 20260823_rls_firm_conjunct_sweep.sql) was FOR ALL: any staff member with the
-- matter could insert a proposal, or set one `confirmed`, through PostgREST,
-- without the executor ever running. Reading stays: `agent_proposals_matter_select`.
drop policy if exists "agent_proposals_matter_write" on public.agent_proposals;

-- ── What an app's suggestion carries ────────────────────────────────────
--
-- `payload` is what Accept would create (validated with lib/core's own zod at
-- filing and again at accept); `evidence` the links and labels the app gives
-- for it, shown as text; `expires_at` when it stops being worth deciding;
-- `dedupe_key` the app's own key, so a retry or a re-detection files nothing
-- new. `created_task_id` names the task an accepted task suggestion made.
alter table public.agent_proposals add column if not exists installation_id uuid;
alter table public.agent_proposals add column if not exists payload jsonb not null default '{}'::jsonb;
alter table public.agent_proposals add column if not exists evidence jsonb not null default '[]'::jsonb;
alter table public.agent_proposals add column if not exists expires_at timestamptz;
alter table public.agent_proposals add column if not exists dedupe_key text;
alter table public.agent_proposals add column if not exists created_task_id text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'agent_proposals_installation_fkey') then
    alter table public.agent_proposals add constraint agent_proposals_installation_fkey
      foreign key (firm_id, installation_id) references public.app_installations (firm_id, id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'agent_proposals_dedupe_key_length') then
    alter table public.agent_proposals add constraint agent_proposals_dedupe_key_length
      check (dedupe_key is null or length(dedupe_key) between 1 and 200);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'agent_proposals_evidence_array') then
    alter table public.agent_proposals add constraint agent_proposals_evidence_array
      check (jsonb_typeof(evidence) = 'array');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'agent_proposals_task_payload') then
    alter table public.agent_proposals add constraint agent_proposals_task_payload
      check (kind <> 'task' or jsonb_typeof(payload->'name') = 'string');
  end if;
  -- An app's suggestion says so, whichever agent filed it.
  if not exists (select 1 from pg_constraint where conname = 'agent_proposals_app_source') then
    alter table public.agent_proposals add constraint agent_proposals_app_source
      check (installation_id is null or source = 'app');
  end if;
end;
$$;

alter table public.agent_proposals drop constraint if exists email_proposals_kind_check;
alter table public.agent_proposals add constraint email_proposals_kind_check
  check (kind in ('deadline_chain', 'file_entry', 'task'));

create unique index if not exists agent_proposals_dedupe
  on public.agent_proposals (firm_id, installation_id, dedupe_key) where dedupe_key is not null;
create index if not exists agent_proposals_installation_day
  on public.agent_proposals (firm_id, installation_id, created_at) where installation_id is not null;

-- A pending deadline chain is one per filer: per installation, or one for the
-- built-in agents together. Keyed on the matter alone, one app's suggestion
-- blocked another's, and the refusal told the second app that someone else's
-- was waiting on that matter.
drop index if exists public.agent_proposals_pending_deadline_uniq;
create unique index if not exists agent_proposals_pending_deadline_uniq
  on public.agent_proposals (firm_id, (coalesce(installation_id::text, '')), matter_id, rule_set_id, trigger_date)
  where kind = 'deadline_chain' and status = 'pending';

-- `updated_at` moves with any change, so an app can list with
-- `updated_since` and find what was decided or lapsed since it last looked.
alter table public.agent_proposals add column if not exists updated_at timestamptz;
update public.agent_proposals set updated_at = coalesce(decided_at, created_at) where updated_at is null;
alter table public.agent_proposals alter column updated_at set default now();
alter table public.agent_proposals alter column updated_at set not null;
drop trigger if exists agent_proposals_touch_updated_at on public.agent_proposals;
create trigger agent_proposals_touch_updated_at
  before update on public.agent_proposals
  for each row execute function public.touch_updated_at();
create index if not exists agent_proposals_installation_updated
  on public.agent_proposals (firm_id, installation_id, updated_at) where installation_id is not null;

-- ── 200 suggestions a day per installation ──────────────────────────────
--
-- The per-minute API ledger (consume_api_call) cannot count a day, and a count
-- read before the insert races a burst of filings. So the ceiling is held in
-- the insert's own transaction: a per-installation advisory lock orders the
-- filings, and the 201st of the Manila day is refused with PT429, which
-- fileProposal turns into 429 `rate_limited`. The ceiling is the trigger's
-- argument, PROPOSALS_PER_DAY in lib/agents/proposals.ts.
create or replace function public.agent_proposals_daily_cap()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_limit integer := coalesce(tg_argv[0], '200')::integer;
  v_day_start timestamptz := date_trunc('day', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila';
  v_count integer;
begin
  if new.installation_id is null or new.firm_id is null then
    return new;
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

-- ── A filing through the API is a run of its own ────────────────────────
alter table public.agent_runs drop constraint if exists agent_runs_trigger_check;
alter table public.agent_runs add constraint agent_runs_trigger_check
  check (trigger in ('cron', 'chat', 'manual', 'webhook', 'api'));

-- ── Each firm's answer for each app agent ───────────────────────────────
--
-- `agents` stays global: one row per (app, agent key), `app:<appId>:<key>`,
-- holding only what the manifest publishes (name, description) and the
-- platform's ceiling. agent_runs.agent_id needs it: it is NOT NULL with an FK
-- to agents(id). What a firm decided lives here, a tenant table: whether the
-- agent may file suggestions in this installation, switched by a partner, an
-- admin or a solo lawyer. There is no `auto`: the CHECK has no such value, so
-- no setting can let an agent act without a person.
--
-- Effective autonomy is the lower of the two rows (lib/agents/registry.ts),
-- and a missing row, or an installation not active, is disabled.
create table if not exists public.installation_agents (
  firm_id uuid not null references public.firms(id) on delete cascade,
  installation_id uuid not null,
  agent_id text not null references public.agents(id) on delete cascade,
  autonomy text not null check (autonomy in ('read_only', 'propose', 'disabled')),
  supervisor_person_id text,
  changed_by text not null,
  changed_at timestamptz not null default now(),
  primary key (firm_id, installation_id, agent_id),
  constraint installation_agents_installation_fkey
    foreign key (firm_id, installation_id) references public.app_installations (firm_id, id) on delete cascade
);

alter table public.installation_agents enable row level security;
revoke all on table public.installation_agents from anon, authenticated;

-- What each agent was approved to suggest, from the manifest the firm
-- approved (lib/agents/app-agents.ts). fileProposal refuses any other kind, so
-- the kinds a partner read on the consent page are the kinds that can arrive.
alter table public.installation_agents add column if not exists proposes text[] not null default '{}';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'installation_agents_proposes_kinds') then
    alter table public.installation_agents add constraint installation_agents_proposes_kinds
      check (proposes <@ array['task', 'deadline_chain']::text[]);
  end if;
end;
$$;

-- ── Apps' agents are not listed to staff through PostgREST ──────────────
--
-- `agents` is global, and an `app:<appId>:<key>` row exists because some firm
-- on the instance installed that app: listing them to every firm's staff tells
-- each firm what the others installed. Staff screens name an app's agents
-- through agentLabels on the service client; the built-in agents stay readable.
drop policy if exists "agents_team_select" on public.agents;
create policy "agents_team_select" on public.agents
  as permissive for select to authenticated
  using ((select public.current_person_id()) is not null and id not like 'app:%');
