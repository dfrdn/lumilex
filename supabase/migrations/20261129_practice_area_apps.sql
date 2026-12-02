-- ── Practice areas a firm may remove and put back ───────────────────────
--
-- RFC 0001 phase 0c (docs/rfcs/0001-implementation-spec.md, B2). Liaison,
-- Cases, Corporate Secretary, Trademarks, Prospects & proposals and the
-- Library get feature keys of their own. Every firm that exists today keeps
-- all six, so nothing changes state: each is entitled, registered, switched on
-- and carried over as an installation. From here a partner may uninstall one
-- (its pages and API then answer not found, its records stay), and a new firm
-- is provisioned with all six installed.
--
-- Data only, and safe to re-run: an entitlement a firm already has a value
-- for wins, an existing integration row is left as it is (a firm that has
-- since uninstalled an area keeps it uninstalled), and only an enabled switch
-- with no live installation becomes one.
--
-- Retake the demo snapshot (docs/demo-instance.md) once this reaches the test
-- project.

update public.firms
   set settings = jsonb_set(
         coalesce(settings, '{}'::jsonb),
         '{features}',
         jsonb_build_object(
           'liaison', true, 'cases', true, 'corporate_secretary', true,
           'trademarks', true, 'intake', true, 'library', true
         ) || coalesce(settings->'features', '{}'::jsonb)
       );

insert into public.firm_integrations (firm_id, feature, enabled, config)
select f.id, k.feature, true, '{}'::jsonb
  from public.firms f
 cross join unnest(array['liaison', 'cases', 'corporate_secretary', 'trademarks', 'intake', 'library']) as k(feature)
on conflict (firm_id, feature) do nothing;

-- Every enabled switch becomes an installation of the app on it, carried over
-- ('migrated', with no recorded grant: none of the six sends anything out by
-- being installed), with a 'grandfathered' consent row by the system.
-- registry.test.ts holds this list to the registry's feature → app map.
with feature_apps (feature, app_id) as (
  values
    ('liaison', 'liaison'),
    ('cases', 'cases'),
    ('corporate_secretary', 'corporate-secretary'),
    ('trademarks', 'trademarks'),
    ('intake', 'intake'),
    ('library', 'library')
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
