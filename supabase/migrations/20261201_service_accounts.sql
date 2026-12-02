-- ── Service accounts: who an app acts as ───────────────────────────────
--
-- RFC 0001 (docs/rfcs/0001-implementation-spec.md, D2 and 0.4). An app that
-- calls the API never holds a Supabase JWT. The server mints a real GoTrue
-- session for the app's service account (lib/api/v1/principal-session.ts) and
-- reads and writes through PostgREST as an ordinary `authenticated` caller, so
-- every RLS policy in the schema decides what the app sees, unchanged.
--
-- A service account is not a `team` row. It stays out of rosters, pickers,
-- the letterhead, DTR and partner counts, and getSession() never returns one.
-- Two kinds:
--
--   service   one per installation, acting at a capped role: lawyer, finance
--             or admin. Never partner or super_user, so partner-only data is
--             unreachable by construction (the CHECK below).
--   delegate  acts as one person (`acts_as_person_id`), only for that
--             person's own grant (phase 2). It resolves live to the person's
--             `team` row and stops the moment they are deactivated.
--
-- The five identity helpers fall through to this table after `team` and
-- before the portal, and only for an active account on an active
-- installation. A policy that reads `team` directly finds no row for a
-- service account and refuses it, which fails closed.
--
-- Deny-by-default RLS, like every app table: read and written through
-- getServiceDbForFirm after the session.

create table if not exists public.service_accounts (
  id text primary key check (id ~ '^svc-[0-9a-f-]{36}$'),
  firm_id uuid not null references public.firms(id) on delete cascade,
  installation_id uuid not null,
  kind text not null check (kind in ('service', 'delegate')),
  role text check (role in ('lawyer', 'finance', 'admin')),
  acts_as_person_id text,
  name text not null check (length(name) between 1 and 120),
  auth_user_id uuid not null unique references auth.users(id) on delete cascade,
  active boolean not null default true,
  created_by text not null,
  created_at timestamptz not null default now(),
  deactivated_at timestamptz,
  constraint service_accounts_kind_shape check (
    (kind = 'service' and role is not null and acts_as_person_id is null)
    or (kind = 'delegate' and role is null and acts_as_person_id is not null)
  ),
  -- Composite, so an account can never hang off another firm's installation.
  constraint service_accounts_installation_fkey
    foreign key (firm_id, installation_id) references public.app_installations (firm_id, id)
);
create unique index if not exists service_accounts_firm_id_id on public.service_accounts (firm_id, id);
create unique index if not exists service_accounts_delegate
  on public.service_accounts (installation_id, acts_as_person_id) where kind = 'delegate';
create index if not exists service_accounts_installation on public.service_accounts (firm_id, installation_id);

alter table public.service_accounts enable row level security;
revoke all on table public.service_accounts from anon, authenticated;

-- The account an internal app acts as, and what its consent covers beyond
-- scopes: the hosts it may receive webhooks on and the events it subscribes
-- to (phase 1c reads the last two; they are born here because they belong to
-- the internal app's consent).
alter table public.app_installations add column if not exists service_account_id text;
alter table public.app_installations add column if not exists webhook_hosts text[] not null default '{}';
alter table public.app_installations add column if not exists event_types text[] not null default '{}';

-- ── The identity helpers, with the service-account branch ───────────────
--
-- Order: team, then an active service account on an active installation,
-- then (current_firm_id only) the portal. A `service` account is itself the
-- person id and role; a `delegate` is the person it acts for, while that
-- person is active. A service account has no name: nothing matches it by one.
-- Proved in a rolled-back block first, with every rls-probe persona unchanged.

create or replace function public.current_person_id()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    (select person_id from public.team where auth_user_id = auth.uid() and active limit 1),
    (select case when sa.kind = 'service' then sa.id else t.person_id end
       from public.service_accounts sa
       join public.app_installations ai
         on ai.firm_id = sa.firm_id and ai.id = sa.installation_id and ai.status = 'active'
       left join public.team t
         on sa.kind = 'delegate' and t.person_id = sa.acts_as_person_id and t.firm_id = sa.firm_id and t.active
      where sa.auth_user_id = auth.uid() and sa.active
      limit 1)
  )
$$;

create or replace function public."current_role"()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    (select role from public.team where auth_user_id = auth.uid() and active limit 1),
    (select case when sa.kind = 'service' then sa.role else t.role end
       from public.service_accounts sa
       join public.app_installations ai
         on ai.firm_id = sa.firm_id and ai.id = sa.installation_id and ai.status = 'active'
       left join public.team t
         on sa.kind = 'delegate' and t.person_id = sa.acts_as_person_id and t.firm_id = sa.firm_id and t.active
      where sa.auth_user_id = auth.uid() and sa.active
      limit 1)
  )
$$;

create or replace function public.current_firm_id()
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select firm_id from (
    select 1 as ord, t.firm_id
      from public.team t
     where t.auth_user_id = auth.uid() and t.active
    union all
    select 2 as ord, sa.firm_id
      from public.service_accounts sa
      join public.app_installations ai
        on ai.firm_id = sa.firm_id and ai.id = sa.installation_id and ai.status = 'active'
     where sa.auth_user_id = auth.uid() and sa.active
       and (sa.kind = 'service' or exists (
         select 1 from public.team t
          where t.person_id = sa.acts_as_person_id and t.firm_id = sa.firm_id and t.active
       ))
    union all
    select 3 as ord, c.firm_id
      from public.client_users cu
      join public.clients c on c.notion_id = cu.client_id
     where cu.auth_user_id = auth.uid() and cu.active
  ) s
  order by ord
  limit 1
$$;

create or replace function public.current_person_identifiers()
returns text[]
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    (select array[person_id, notion_id] from public.team where auth_user_id = auth.uid() and active limit 1),
    (select case when sa.kind = 'service' then array[sa.id] else array[t.person_id, t.notion_id] end
       from public.service_accounts sa
       join public.app_installations ai
         on ai.firm_id = sa.firm_id and ai.id = sa.installation_id and ai.status = 'active'
       left join public.team t
         on sa.kind = 'delegate' and t.person_id = sa.acts_as_person_id and t.firm_id = sa.firm_id and t.active
      where sa.auth_user_id = auth.uid() and sa.active
        and (sa.kind = 'service' or t.person_id is not null)
      limit 1)
  )
$$;

create or replace function public.current_person_name()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    (select name from public.team where auth_user_id = auth.uid() and active limit 1),
    (select t.name
       from public.service_accounts sa
       join public.app_installations ai
         on ai.firm_id = sa.firm_id and ai.id = sa.installation_id and ai.status = 'active'
       join public.team t
         on t.person_id = sa.acts_as_person_id and t.firm_id = sa.firm_id and t.active
      where sa.auth_user_id = auth.uid() and sa.active and sa.kind = 'delegate'
      limit 1)
  )
$$;
