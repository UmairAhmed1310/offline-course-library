-- 0006_assignments (API-06, database part). Up migration. Requires 0001 to 0005.
-- An admin assigns one course release (course id, version, sequence, manifest hash) to a class,
-- a group or one learner. Test data only until the restore drill in ADR-0001 section 4A has passed.
--
-- REVIEW NOTE (high tier): no new SECURITY DEFINER function; the definer list stays at four.
-- audit_row (definer) is replaced to add the table assignments. erase_member is replaced to delete
-- assignments made directly to the erased person.
--
-- NOT here: the HTTP endpoint, a package registry (nothing checks that the release exists or is
-- signed and current: API-05), entitlements for downloads, and reporting (API-08).
-- Events are NOT rejected for lack of an assignment, so no learning record is lost.

create table app.assignments (
  tenant_id        uuid        not null references app.tenants (id) on delete restrict,
  id               uuid        not null default gen_random_uuid(),
  -- Same formats as the signed release statement (ADR-0004).
  course_id        text        not null check (course_id ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  course_version   text        not null check (course_version ~ '^[0-9]{1,4}[.][0-9]{1,4}$'),
  release_sequence bigint      not null check (release_sequence between 1 and 9007199254740991),
  package_hash     text        not null check (package_hash ~ '^sha256:[0-9a-f]{64}$'), -- sha256 of manifest.json
  group_id         uuid,
  membership_id    uuid,
  due_at           timestamptz,
  status           text        not null default 'active' check (status in ('active', 'cancelled')),
  created_at       timestamptz not null default now(),
  primary key (tenant_id, id),
  check (num_nonnulls(group_id, membership_id) = 1),
  -- restrict: history is not removed by deleting a group or membership; archive or remove instead.
  foreign key (tenant_id, group_id) references app.groups (tenant_id, id) on delete restrict,
  foreign key (tenant_id, membership_id) references app.memberships (tenant_id, id) on delete restrict
);
-- One active assignment of a course per target. To change version: cancel, then assign again.
create unique index assignments_group_uidx  on app.assignments (tenant_id, group_id, course_id)      where status = 'active' and group_id is not null;
create unique index assignments_member_uidx on app.assignments (tenant_id, membership_id, course_id) where status = 'active' and membership_id is not null;

alter table app.assignments enable row level security;
alter table app.assignments force  row level security;

-- Read: admins the whole tenant; others what is assigned to them or to a group they belong to;
-- instructors also what is assigned directly to members of their groups.
create policy assignments_read on app.assignments for select to app_request
  using (tenant_id = app.current_tenant() and (
    app.is_admin()
    or membership_id = app.current_membership()
    or group_id in (select app.my_group_ids())
    or (app.current_member_role() = 'instructor' and membership_id in (
          select gm.membership_id from app.group_members gm where gm.group_id in (select app.my_group_ids())))));
create policy assignments_insert on app.assignments for insert to app_request
  with check (tenant_id = app.current_tenant() and app.is_admin());
create policy assignments_update on app.assignments for update to app_request
  using (tenant_id = app.current_tenant() and app.is_admin())
  with check (tenant_id = app.current_tenant() and app.is_admin());
-- No delete policy or grant: an assignment is cancelled, not deleted.

-- id, status and created_at are set by the database; only the due date and status can change.
grant select on app.assignments to app_request;
grant insert (tenant_id, course_id, course_version, release_sequence, package_hash, group_id, membership_id, due_at) on app.assignments to app_request;
grant update (due_at, status) on app.assignments to app_request;

-- A new assignment needs a usable target; a cancelled one stays cancelled.
create function app.assignment_guard() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if old.status = 'cancelled' then raise exception 'a cancelled assignment cannot be changed' using errcode = '23514'; end if;
    return new;
  end if;
  if new.group_id is not null and not exists (
       select 1 from app.groups g where g.tenant_id = new.tenant_id and g.id = new.group_id and g.status = 'active') then
    raise exception 'group is not available for assignment' using errcode = '23514';
  end if;
  if new.membership_id is not null and not exists (
       select 1 from app.memberships m where m.tenant_id = new.tenant_id and m.id = new.membership_id
          and m.status in ('invited', 'active') and m.role <> 'integration') then
    raise exception 'member is not available for assignment' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger assignments_guard before insert or update on app.assignments
  for each row execute function app.assignment_guard();

-- What the current person has to study: active assignments made to them or to one of their
-- active groups. Runs as the caller, so row security applies.
create function app.my_assignments() returns setof app.assignments
  language sql stable security invoker set search_path = ''
as $$
  select a.* from app.assignments a
   where a.tenant_id = app.current_tenant() and a.status = 'active'
     and (a.membership_id = app.current_membership()
          or exists (select 1 from app.group_members gm
                       join app.groups g on g.tenant_id = gm.tenant_id and g.id = gm.group_id
                      where gm.tenant_id = a.tenant_id and gm.group_id = a.group_id
                        and gm.membership_id = app.current_membership() and g.status = 'active'))
   order by a.course_id, a.release_sequence desc, a.id
$$;
revoke all on function app.my_assignments() from public;
grant execute on function app.my_assignments() to app_request;

-- Audit: who assigned or cancelled what (ids, release and dates only).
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
create trigger audit_assignments after insert or update or delete on app.assignments
  for each row execute function app.audit_row();

-- Erasure also removes assignments made directly to the person.
grant select (tenant_id, id, membership_id), delete on app.assignments to app_retention;
create policy assignments_ret_read   on app.assignments for select to app_retention using (true);
create policy assignments_ret_delete on app.assignments for delete to app_retention using (membership_id is not null);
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

insert into app.schema_migrations (version) values ('0006_assignments');
