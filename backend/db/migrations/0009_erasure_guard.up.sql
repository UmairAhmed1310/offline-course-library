-- 0009_erasure_guard (API-11 fix). Up migration. Requires 0001 to 0006; not 0007 or 0008.
-- Threat DL-3. Before this, a tenant admin could set a membership to 'erased' with a plain update:
-- nothing was deleted, and app.erase_member then answered already_erased.
--   1. Ordinary roles can no longer create, set, change or delete an erased membership, or put an
--      erased member in a group. The erasure role and roles that bypass row security still can.
--   2. app.erase_member finishes the job for a row that is already marked 'erased'.
-- No data changes when this is applied. See backend/db/README.md for how to find affected rows.
-- REVIEW NOTE (high tier): no new SECURITY DEFINER function. One new grant: app_retention may read
-- users.auth_subject (it could already write it).

-- Allow-list, not a deny-list: a login role that inherits app_request without SET ROLE is refused too.
-- Only the erasure role, and roles that bypass row security anyway, may touch an erased membership.
create function app.erased_status_guard() returns trigger
  language plpgsql security invoker set search_path = ''
as $$
declare
  v_touches boolean;
begin
  if tg_op = 'DELETE' then v_touches := old.status = 'erased';
  elsif tg_op = 'INSERT' then v_touches := new.status = 'erased';
  else v_touches := new.status = 'erased' or old.status = 'erased';
  end if;
  if v_touches and current_user <> 'app_retention'
     and not exists (select 1 from pg_catalog.pg_roles r where r.rolname = current_user and (r.rolsuper or r.rolbypassrls)) then
    raise exception 'erased_is_reserved: use the erasure process' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
revoke all on function app.erased_status_guard() from public;
create trigger memberships_erased_status_guard before insert or update or delete on app.memberships
  for each row execute function app.erased_status_guard();

-- Nothing new is attached to an erased member.
create function app.erased_member_link_guard() returns trigger
  language plpgsql security invoker set search_path = ''
as $$
begin
  if exists (select 1 from app.memberships m where m.tenant_id = new.tenant_id and m.id = new.membership_id and m.status = 'erased') then
    raise exception 'erased_is_reserved: the member is erased' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function app.erased_member_link_guard() from public;
create trigger group_members_erased_guard before insert or update on app.group_members
  for each row execute function app.erased_member_link_guard();

-- Erasure needs to see whether an identity is already scrubbed, so that a repeat is reported truthfully.
grant select (auth_subject) on app.users to app_retention;

create or replace function app.erase_member(p_tenant uuid, p_membership uuid) returns jsonb
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  v_user uuid; v_role text; v_status text; v_events int; v_scrubbed boolean := false;
  v_again boolean; v_links int; v_assigned int;
begin
  select m.user_id, m.role, m.status into v_user, v_role, v_status
    from app.memberships m where m.tenant_id = p_tenant and m.id = p_membership;
  if not found then raise exception 'membership not found' using errcode = 'P0002'; end if;
  -- 'erased' on the row is not proof that the data is gone (it could be set directly before 0009),
  -- so the steps below always run. Each of them is safe to repeat.
  v_again := v_status = 'erased';
  if v_role = 'org_owner' and v_status = 'active' and not exists (
       select 1 from app.memberships o
        where o.tenant_id = p_tenant and o.role = 'org_owner' and o.status = 'active' and o.id <> p_membership) then
    raise exception 'cannot erase the last active owner' using errcode = '23514';
  end if;

  with d as (delete from app.events e where e.tenant_id = p_tenant and e.membership_id = p_membership returning 1)
    select count(*) into v_events from d;
  delete from app.group_members gm where gm.tenant_id = p_tenant and gm.membership_id = p_membership;
  get diagnostics v_links = row_count;
  delete from app.assignments a where a.tenant_id = p_tenant and a.membership_id = p_membership;
  get diagnostics v_assigned = row_count;
  update app.memberships set status = 'erased' where tenant_id = p_tenant and id = p_membership and status <> 'erased';

  if not exists (select 1 from app.memberships o where o.user_id = v_user and o.status <> 'erased') then
    update app.users set auth_subject = 'erased:' || v_user::text, status = 'disabled' where id = v_user and kind = 'person' and (auth_subject not like 'erased:%' or status <> 'disabled');
    v_scrubbed := found;
  end if;

  if v_again and v_events = 0 and v_links = 0 and v_assigned = 0 and not v_scrubbed then
    return jsonb_build_object('already_erased', true);
  end if;

  insert into app.audit_log (tenant_id, actor_membership_id, actor_role, action, entity_type, entity_id, detail)
  values (p_tenant, null, 'system', 'member.erased', 'membership', p_membership,
          jsonb_build_object('events_deleted', v_events, 'identity_scrubbed', v_scrubbed));
  return jsonb_build_object('already_erased', false, 'events_deleted', v_events, 'identity_scrubbed', v_scrubbed);
end $$;

insert into app.schema_migrations (version) values ('0009_erasure_guard');
