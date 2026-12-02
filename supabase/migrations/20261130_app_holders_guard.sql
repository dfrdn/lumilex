-- ── An app people work in cannot be removed under them ──────────────────
--
-- RFC 0001 phase 0c (docs/rfcs/0001-implementation-spec.md, B7 "Stranded
-- liaison staff"). The install rule refuses to uninstall Liaison while an
-- active liaison officer or chief liaison officer exists (`has_holders`), but
-- it counts them when the Apps page loads, before apply_app_change runs. A
-- role change committed in between would still let the area go, and those
-- people would sign in to a home that is not found.
--
-- This trigger counts again inside the uninstall's own transaction, when the
-- installation row turns to 'removed', and refuses with PT409 (hint
-- `has_holders`), which lib/apps/apply.ts reports as has_holders. The roles
-- mirror HOLDER_ROLES in lib/apps/holders.ts; change both together.
--
-- Safe to re-run: create or replace, and the trigger is dropped first.

create or replace function public.app_installations_guard_holders()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_roles text[];
  v_holders integer;
begin
  if new.status <> 'removed' or old.status = 'removed' then
    return new;
  end if;
  v_roles := case new.app_id
    when 'liaison' then array['liaison_officer', 'chief_liaison_officer']
  end;
  if v_roles is null then
    return new;
  end if;
  select count(*) into v_holders
    from public.team
   where firm_id = new.firm_id and active and role = any (v_roles);
  if v_holders > 0 then
    raise exception 'app_installations: % still has % active holder(s)', new.app_id, v_holders
      using errcode = 'PT409', hint = 'has_holders';
  end if;
  return new;
end;
$$;

revoke execute on function public.app_installations_guard_holders() from public, anon, authenticated, service_role;

drop trigger if exists app_installations_guard_holders on public.app_installations;
create trigger app_installations_guard_holders
  before update of status on public.app_installations
  for each row execute function public.app_installations_guard_holders();
