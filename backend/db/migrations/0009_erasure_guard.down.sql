-- 0009_erasure_guard. Rollback to the 0006 state. Re-opens the defect described in the up file.
-- No data is lost. Roll back before 0006.
drop trigger memberships_erased_status_guard on app.memberships;
drop function app.erased_status_guard();
drop trigger group_members_erased_guard on app.group_members;
drop function app.erased_member_link_guard();
revoke select (auth_subject) on app.users from app_retention;
create or replace function app.erase_member(p_tenant uuid, p_membership uuid) returns jsonb
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  v_user uuid; v_role text; v_status text; v_events int; v_scrubbed boolean := false;
begin
  select m.user_id, m.role, m.status into v_user, v_role, v_status
    from app.memberships m where m.tenant_id = p_tenant and m.id = p_membership;
  if not found then raise exception 'membership not found' using errcode = 'P0002'; end if;
  if v_status = 'erased' then return jsonb_build_object('already_erased', true); end if;
  if v_role = 'org_owner' and v_status = 'active' and not exists (
       select 1 from app.memberships o
        where o.tenant_id = p_tenant and o.role = 'org_owner' and o.status = 'active' and o.id <> p_membership) then
    raise exception 'cannot erase the last active owner' using errcode = '23514';
  end if;

  with d as (delete from app.events e where e.tenant_id = p_tenant and e.membership_id = p_membership returning 1)
    select count(*) into v_events from d;
  delete from app.group_members gm where gm.tenant_id = p_tenant and gm.membership_id = p_membership;
  delete from app.assignments a where a.tenant_id = p_tenant and a.membership_id = p_membership;
  update app.memberships set status = 'erased' where tenant_id = p_tenant and id = p_membership;

  if not exists (select 1 from app.memberships o where o.user_id = v_user and o.status <> 'erased') then
    update app.users set auth_subject = 'erased:' || v_user::text, status = 'disabled' where id = v_user and kind = 'person';
    v_scrubbed := found;
  end if;

  insert into app.audit_log (tenant_id, actor_membership_id, actor_role, action, entity_type, entity_id, detail)
  values (p_tenant, null, 'system', 'member.erased', 'membership', p_membership,
          jsonb_build_object('events_deleted', v_events, 'identity_scrubbed', v_scrubbed));
  return jsonb_build_object('already_erased', false, 'events_deleted', v_events, 'identity_scrubbed', v_scrubbed);
end $$;
delete from app.schema_migrations where version = '0009_erasure_guard';
