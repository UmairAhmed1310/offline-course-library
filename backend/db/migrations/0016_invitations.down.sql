-- Rollback of 0016_invitations. Destroys invitations (open codes stop working). Memberships that were
-- made by redeeming stay, and so do the audit entries. Stop the server first.
drop function app.redeem_invitation(text, text, text);
drop function app.create_invitation(text, text, uuid, int);
drop table app.invitations;
drop policy audit_inv_read         on app.audit_log;
revoke select (tenant_id, occurred_at, action, entity_type, entity_id) on app.audit_log from app_inviter;
drop policy tenants_inv_read       on app.tenants;
drop policy users_inv_read         on app.users;
drop policy users_inv_insert       on app.users;
drop policy memberships_inv_read   on app.memberships;
drop policy memberships_inv_insert on app.memberships;
drop policy groups_inv_read        on app.groups;
drop policy group_members_inv_insert on app.group_members;
revoke all on app.tenants, app.users, app.memberships, app.groups, app.group_members from app_inviter;
revoke insert (auth_issuer, auth_subject, kind) on app.users from app_inviter;
revoke insert (tenant_id, user_id, role, status) on app.memberships from app_inviter;
revoke insert (tenant_id, group_id, membership_id) on app.group_members from app_inviter;
revoke usage on schema app from app_inviter;
delete from app.rate_limits where name in ('identity_invite', 'address_invite');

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
    when 'tenant_retention' then v_fields := array['retention_days'];      v_entity_type := 'tenant_retention';
    when 'assignments'   then v_fields := array['course_id', 'course_version', 'release_sequence', 'package_hash', 'group_id', 'membership_id', 'due_at', 'status']; v_entity_type := 'assignment';
    when 'release_outlines' then v_fields := array['course_id', 'package_hash', 'item_count']; v_entity_type := 'release_outline';
    else raise exception 'audit_row: table not audited';
  end case;

  v_rec := case when tg_op = 'DELETE' then old else new end;
  v_row := to_jsonb(v_rec);
  v_tenant := case when tg_table_name = 'tenants' then (v_row ->> 'id')::uuid else (v_row ->> 'tenant_id')::uuid end;
  v_entity := case when tg_table_name = 'group_members' then (v_row ->> 'membership_id')::uuid
                   when tg_table_name = 'tenant_retention' then (v_row ->> 'tenant_id')::uuid
                   else (v_row ->> 'id')::uuid end;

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
delete from app.schema_migrations where version = '0016_invitations';
