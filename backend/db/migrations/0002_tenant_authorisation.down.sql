-- 0002_tenant_authorisation (API-04). Rollback to the 0001 state. Keeps all data.
-- Roles are left in place.
drop policy memberships_read on app.memberships;
drop policy memberships_insert on app.memberships;
drop policy memberships_update on app.memberships;
drop policy memberships_delete on app.memberships;
drop policy groups_read on app.groups;
drop policy groups_write_insert on app.groups;
drop policy groups_write_update on app.groups;
drop policy groups_write_delete on app.groups;
drop policy group_members_read on app.group_members;
drop policy group_members_insert on app.group_members;
drop policy group_members_update on app.group_members;
drop policy group_members_delete on app.group_members;
drop policy tenants_definer_read on app.tenants;
drop policy users_definer_read on app.users;
drop policy memberships_definer_read on app.memberships;
drop policy group_members_definer_read on app.group_members;

drop function app.begin_request(uuid, uuid);
drop function app.my_group_ids();
drop function app.is_admin();
drop function app.current_member_role();
drop function app.current_membership();

revoke select on app.tenants, app.users, app.memberships, app.group_members from app_definer;
revoke usage on schema app from app_definer;

-- Back to the 0001 tenant-only policies.
create policy memberships_request_all on app.memberships
  for all to app_request using (tenant_id = app.current_tenant()) with check (tenant_id = app.current_tenant());
create policy groups_request_all on app.groups
  for all to app_request using (tenant_id = app.current_tenant()) with check (tenant_id = app.current_tenant());
create policy group_members_request_all on app.group_members
  for all to app_request using (tenant_id = app.current_tenant()) with check (tenant_id = app.current_tenant());

delete from app.schema_migrations where version = '0002_tenant_authorisation';
