-- ── The instance's block list ───────────────────────────────────────────
--
-- RFC 0001 (docs/rfcs/0001-implementation-spec.md, A2). Whoever runs a
-- Lumilex instance may block an app on it: a blocked app cannot be installed
-- or approved by any firm, and `resolveFeature` reports `blocked_on_instance`
-- before any other reason, so an installed one stops at once. Uninstalling is
-- never refused for a block — narrowing is always allowed.
--
-- Global (no firm_id): a block is a fact about the instance, not a tenant.
-- Deny-by-default RLS with no policies; read and written only through the
-- raw service-role client in lib/apps/instance-policy.ts and
-- lib/platform/firms.ts, both on the eslint allowlist's global-table group.
-- `changed_by` is the operator's auth_user_id, as audit rows record it.

create table if not exists public.platform_app_policy (
  app_id text primary key
    check (app_id ~ '^[a-z0-9-]+(\.[a-z0-9-]+)*$' and length(app_id) <= 120),
  blocked boolean not null default false,
  reason text not null default '' check (length(reason) <= 200),
  changed_by uuid,
  changed_at timestamptz not null default now()
);

alter table public.platform_app_policy enable row level security;
revoke all on table public.platform_app_policy from anon, authenticated;
