-- 0005_retention (API-11). Rollback. DESTROYS the retention settings (export them first).
-- Erased memberships are set back to 'removed' so the old status rule can return: that part is lossy,
-- and erased data and scrubbed identity links are NOT restored (they are gone).
-- 0001 to 0004 are untouched, except that audit_row goes back to its 0004 text.
drop trigger audit_tenant_retention on app.tenant_retention;
create or replace function app.audit_row() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  v_fields text[]; v_entity_type text; v_rec record;
  v_row jsonb; v_old jsonb; v_new jsonb;
  v_tenant uuid; v_entity uuid; v_detail jsonb; v_verb text;
begin
  case tg_table_name
    when 'memberships'   then v_fields := array['user_id', 'role', 'status'];  v_entity_type := 'membership';
    when 'groups'        then v_fields := array['kind', 'status'];             v_entity_type := 'group';
    when 'group_members' then v_fields := array['group_id', 'membership_id'];  v_entity_type := 'group_member';
    when 'tenants'       then v_fields := array['status'];                     v_entity_type := 'tenant';
    else raise exception 'audit_row: table not audited';
  end case;

  v_rec := case when tg_op = 'DELETE' then old else new end;
  v_row := to_jsonb(v_rec);
  v_tenant := case when tg_table_name = 'tenants' then (v_row ->> 'id')::uuid else (v_row ->> 'tenant_id')::uuid end;
  v_entity := case when tg_table_name = 'group_members' then (v_row ->> 'membership_id')::uuid else (v_row ->> 'id')::uuid end;

  if tg_op in ('UPDATE', 'DELETE') then
    select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) into v_old from jsonb_each(to_jsonb(old)) as e(k, v) where k = any (v_fields);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) into v_new from jsonb_each(to_jsonb(new)) as e(k, v) where k = any (v_fields);
  end if;

  if tg_op = 'UPDATE' then
    if v_old = v_new then return null; end if;
    v_verb := 'updated'; v_detail := jsonb_build_object('old', v_old, 'new', v_new);
  elsif tg_op = 'INSERT' then
    v_verb := 'created'; v_detail := jsonb_build_object('new', v_new);
  else
    v_verb := 'deleted'; v_detail := jsonb_build_object('old', v_old);
  end if;

  insert into app.audit_log (tenant_id, actor_membership_id, actor_role, action, entity_type, entity_id, detail)
  values (v_tenant, app.current_membership(), coalesce(app.current_member_role(), 'system'),
          v_entity_type || '.' || v_verb, v_entity_type, v_entity, v_detail);
  return null;
end $$;

drop function app.erase_member(uuid, uuid);
drop function app.purge_expired_events(timestamptz, int);
drop table app.tenant_retention;
update app.memberships set status = 'removed' where status = 'erased';
alter table app.memberships drop constraint memberships_status_check;
alter table app.memberships add constraint memberships_status_check
  check (status in ('invited', 'active', 'suspended', 'removed'));
drop policy events_ret_read   on app.events;
drop policy events_ret_delete on app.events;
drop policy memberships_ret_read on app.memberships;
drop policy memberships_ret_update on app.memberships;
drop policy group_members_ret_read on app.group_members;
drop policy group_members_ret_delete on app.group_members;
drop policy users_ret_read on app.users;
drop policy users_ret_update on app.users;
drop policy audit_ret_insert on app.audit_log;
revoke all on all tables in schema app from app_retention;
revoke usage on schema app from app_retention;
-- The role app_retention itself is not dropped (roles are never dropped, as in 0001 to 0004).
delete from app.schema_migrations where version = '0005_retention';
