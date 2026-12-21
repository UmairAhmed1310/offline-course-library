-- 0002_tenant_authorisation (API-04). Up migration. Requires 0001.
-- Adds (1) a server-derived request context: app.begin_request(user, tenant), and
-- (2) role rules inside a tenant. Tenant isolation from 0001 stays the first condition of every policy.
-- Test data only until the restore drill in ADR-0001 section 4A has passed.
--
-- REVIEW NOTE (high tier): this file adds the only two SECURITY DEFINER functions in the schema.
-- Each is owned by the NOLOGIN role app_definer, has search_path fixed to empty, uses fully
-- qualified names, is not executable by PUBLIC, and is checked by the schema-audit test.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_definer') then
    create role app_definer nologin nosuperuser nobypassrls;
  end if;
end $$;
grant app_definer to current_user;  -- lets the migration role hand function ownership to app_definer

grant usage on schema app to app_definer;
grant select on app.tenants, app.users, app.memberships, app.group_members to app_definer;
create policy tenants_definer_read       on app.tenants       for select to app_definer using (true);
create policy users_definer_read         on app.users         for select to app_definer using (true);
create policy memberships_definer_read   on app.memberships   for select to app_definer using (true);
create policy group_members_definer_read on app.group_members for select to app_definer using (true);

-- Context accessors. Plain SQL, read settings only, touch no table.
create function app.current_membership() returns uuid
  language sql stable
as $$ select nullif(current_setting('app.membership_id', true), '')::uuid $$;

create function app.current_member_role() returns text
  language sql stable
as $$ select nullif(current_setting('app.member_role', true), '') $$;

create function app.is_admin() returns boolean
  language sql stable
as $$ select coalesce(app.current_member_role() in ('org_owner', 'org_admin'), false) $$;

-- Starts a request. The API calls it once per transaction with the user id from the VERIFIED token.
-- The tenant, membership and role are looked up here from server-side data; nothing the client
-- sends is used. Fails if there is no active membership in an active tenant.
create function app.begin_request(p_user uuid, p_tenant uuid) returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_membership uuid;
  v_role text;
begin
  select m.id, m.role into v_membership, v_role
    from app.memberships m
    join app.tenants t on t.id = m.tenant_id
    join app.users u on u.id = m.user_id
   where m.user_id = p_user and m.tenant_id = p_tenant
     and m.status = 'active' and t.status = 'active' and u.status = 'active';
  if v_membership is null then
    raise exception 'no active membership' using errcode = '42501';
  end if;
  perform pg_catalog.set_config('app.tenant_id', p_tenant::text, true);
  perform pg_catalog.set_config('app.membership_id', v_membership::text, true);
  perform pg_catalog.set_config('app.member_role', v_role, true);
end $$;

-- The groups the current membership belongs to, in the current tenant. Definer so that the
-- policies can use it without a policy calling itself.
create function app.my_group_ids() returns setof uuid
  language sql stable security definer set search_path = ''
as $$
  select gm.group_id from app.group_members gm
   where gm.tenant_id = app.current_tenant() and gm.membership_id = app.current_membership()
$$;

alter function app.begin_request(uuid, uuid) owner to app_definer;
alter function app.my_group_ids() owner to app_definer;
revoke all on function app.begin_request(uuid, uuid) from public;
revoke all on function app.my_group_ids() from public;
grant execute on function app.begin_request(uuid, uuid) to app_request;
grant execute on function app.my_group_ids() to app_request;
grant execute on function app.current_membership(), app.current_member_role(), app.is_admin() to app_request, app_definer;

-- Replace the 0001 request policies with role-aware ones.
drop policy memberships_request_all   on app.memberships;
drop policy groups_request_all        on app.groups;
drop policy group_members_request_all on app.group_members;

-- memberships. Read: admins all; everyone their own; instructors also members of their groups.
create policy memberships_read on app.memberships for select to app_request
  using (tenant_id = app.current_tenant() and (
    app.is_admin()
    or id = app.current_membership()
    or (app.current_member_role() = 'instructor' and id in (
          select gm.membership_id from app.group_members gm where gm.group_id in (select app.my_group_ids())))));
-- Write: admins only; only an owner may create, change or remove an owner membership.
create policy memberships_insert on app.memberships for insert to app_request
  with check (tenant_id = app.current_tenant() and app.is_admin()
    and (role <> 'org_owner' or app.current_member_role() = 'org_owner'));
create policy memberships_update on app.memberships for update to app_request
  using (tenant_id = app.current_tenant() and app.is_admin()
    and (role <> 'org_owner' or app.current_member_role() = 'org_owner'))
  with check (tenant_id = app.current_tenant() and app.is_admin()
    and (role <> 'org_owner' or app.current_member_role() = 'org_owner'));
create policy memberships_delete on app.memberships for delete to app_request
  using (tenant_id = app.current_tenant() and app.is_admin()
    and (role <> 'org_owner' or app.current_member_role() = 'org_owner'));

-- groups. Read: admins all; others only groups they belong to. Write: admins.
create policy groups_read on app.groups for select to app_request
  using (tenant_id = app.current_tenant() and (app.is_admin() or id in (select app.my_group_ids())));
create policy groups_write_insert on app.groups for insert to app_request
  with check (tenant_id = app.current_tenant() and app.is_admin());
create policy groups_write_update on app.groups for update to app_request
  using (tenant_id = app.current_tenant() and app.is_admin())
  with check (tenant_id = app.current_tenant() and app.is_admin());
create policy groups_write_delete on app.groups for delete to app_request
  using (tenant_id = app.current_tenant() and app.is_admin());

-- group_members. Read: admins all; learners and integrations their own rows; instructors the
-- rows of their groups. Write: admins.
create policy group_members_read on app.group_members for select to app_request
  using (tenant_id = app.current_tenant() and (
    app.is_admin()
    or membership_id = app.current_membership()
    or (app.current_member_role() = 'instructor' and group_id in (select app.my_group_ids()))));
create policy group_members_insert on app.group_members for insert to app_request
  with check (tenant_id = app.current_tenant() and app.is_admin());
create policy group_members_update on app.group_members for update to app_request
  using (tenant_id = app.current_tenant() and app.is_admin())
  with check (tenant_id = app.current_tenant() and app.is_admin());
create policy group_members_delete on app.group_members for delete to app_request
  using (tenant_id = app.current_tenant() and app.is_admin());

insert into app.schema_migrations (version) values ('0002_tenant_authorisation');
