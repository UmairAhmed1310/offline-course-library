-- 0005_retention (API-11, database part). Up migration. Requires 0001 to 0004.
-- Retention and erasure for learner data (threat model DL-2 and DL-3).
-- Test data only until the restore drill in ADR-0001 section 4A has passed.
--
-- REVIEW NOTE (high tier): no new SECURITY DEFINER function. The definer list stays at four.
-- Deletion is done by a separate NOLOGIN role, app_retention, meant for a scheduled job and for
-- an operator-run erasure. It is never used for an HTTP request. It can read only the columns it
-- needs, delete events and group links, set a membership to 'erased', scrub a user's identity link
-- and write two kinds of audit rows. The request role still cannot delete events (append-only).
-- audit_row (a definer function) is replaced to cover the new table tenant_retention only.
--
-- NOT here: the scheduler that calls the purge, the HTTP or operator path that calls erasure,
-- exports, tenant closure, derived reporting rows (API-08) and backup expiry (a hosting rule: see
-- backend/db/README.md "Retention and erasure"). Data already in a backup file is not touched.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_retention') then
    create role app_retention nologin nosuperuser nobypassrls;
  end if;
end $$;
grant usage on schema app to app_retention;

-- One optional row per tenant. No row means: keep until deleted on request.
-- At least 30 days, at most 10 years, so a typing mistake cannot wipe recent learning.
create table app.tenant_retention (
  tenant_id      uuid primary key references app.tenants (id) on delete restrict,
  retention_days int  not null check (retention_days between 30 and 3650),
  updated_at     timestamptz not null default now()
);
alter table app.tenant_retention enable row level security;
alter table app.tenant_retention force  row level security;
create policy tenant_retention_read on app.tenant_retention for select to app_request
  using (tenant_id = app.current_tenant() and app.is_admin());
create policy tenant_retention_insert on app.tenant_retention for insert to app_request
  with check (tenant_id = app.current_tenant() and app.is_admin());
create policy tenant_retention_update on app.tenant_retention for update to app_request
  using (tenant_id = app.current_tenant() and app.is_admin())
  with check (tenant_id = app.current_tenant() and app.is_admin());
create policy tenant_retention_delete on app.tenant_retention for delete to app_request
  using (tenant_id = app.current_tenant() and app.is_admin());
create policy tenant_retention_ret_read on app.tenant_retention for select to app_retention using (true);
grant select, insert, update, delete on app.tenant_retention to app_request;
grant select on app.tenant_retention to app_retention;

-- Changes to the setting are audited like other admin changes (id and number only).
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

create trigger audit_tenant_retention after insert or update or delete on app.tenant_retention
  for each row execute function app.audit_row();

-- A membership can now be 'erased': its learning data is gone and its identity link is scrubbed.
alter table app.memberships drop constraint memberships_status_check;
alter table app.memberships add constraint memberships_status_check
  check (status in ('invited', 'active', 'suspended', 'removed', 'erased'));

-- Narrow rights for the retention role. Policies are per table and name the role.
grant select (tenant_id, event_id, membership_id, received_at) on app.events to app_retention;
grant delete on app.events to app_retention;
create policy events_ret_read   on app.events for select to app_retention using (true);
create policy events_ret_delete on app.events for delete to app_retention using (true);

grant select on app.memberships, app.group_members to app_retention;
create policy memberships_ret_read   on app.memberships   for select to app_retention using (true);
create policy group_members_ret_read on app.group_members for select to app_retention using (true);
grant delete on app.group_members to app_retention;
create policy group_members_ret_delete on app.group_members for delete to app_retention using (true);

grant update (status) on app.memberships to app_retention;
create policy memberships_ret_update on app.memberships for update to app_retention
  using (true) with check (status = 'erased');

grant select (id, kind, status) on app.users to app_retention;
grant update (auth_subject, status) on app.users to app_retention;
create policy users_ret_read   on app.users for select to app_retention using (true);
create policy users_ret_update on app.users for update to app_retention
  using (kind = 'person') with check (auth_subject like 'erased:%' and status = 'disabled');

-- The retention role may add only these two kinds of audit rows, always as 'system'.
grant insert on app.audit_log to app_retention;
create policy audit_ret_insert on app.audit_log for insert to app_retention
  with check (actor_membership_id is null and actor_role = 'system' and action in ('retention.purged', 'member.erased'));

-- Delete events older than each tenant's retention. At most p_max rows per call (default 10000),
-- so a job can repeat it until "more" is false. p_now exists for tests; a time in the future is refused.
create function app.purge_expired_events(p_now timestamptz default now(), p_max int default 10000) returns jsonb
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  r record; v_n int; v_left int := p_max; v_total int := 0; v_list jsonb := '[]'::jsonb;
begin
  if p_now > now() + interval '1 minute' then raise exception 'p_now is in the future' using errcode = '22023'; end if;
  if p_max is null or p_max < 1 or p_max > 100000 then raise exception 'p_max out of range' using errcode = '22023'; end if;
  for r in select tr.tenant_id, tr.retention_days from app.tenant_retention tr order by tr.tenant_id loop
    exit when v_left <= 0;
    with d as (
      delete from app.events e
       where (e.tenant_id, e.event_id) in (
               select e2.tenant_id, e2.event_id from app.events e2
                where e2.tenant_id = r.tenant_id and e2.received_at < p_now - make_interval(days => r.retention_days)
                limit v_left)
      returning 1)
    select count(*) into v_n from d;
    if v_n > 0 then
      v_left := v_left - v_n; v_total := v_total + v_n;
      v_list := v_list || jsonb_build_object('tenant_id', r.tenant_id, 'deleted', v_n);
      insert into app.audit_log (tenant_id, actor_membership_id, actor_role, action, entity_type, entity_id, detail)
      values (r.tenant_id, null, 'system', 'retention.purged', 'tenant', r.tenant_id,
              jsonb_build_object('events_deleted', v_n, 'retention_days', r.retention_days));
    end if;
  end loop;
  return jsonb_build_object('deleted', v_total, 'tenants', v_list, 'more', v_left <= 0);
end $$;

-- Erase one learner's data in one tenant: events, group links, then the membership is set to
-- 'erased'. If the person has no other live membership, the identity link is scrubbed too, so the
-- same sign-in no longer finds this user. Safe to repeat. Refuses to erase the last active owner.
-- Audit rows keep only ids and counts, so they hold no personal data after this runs.
create function app.erase_member(p_tenant uuid, p_membership uuid) returns jsonb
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

revoke all on function app.purge_expired_events(timestamptz, int) from public;
revoke all on function app.erase_member(uuid, uuid) from public;
grant execute on function app.purge_expired_events(timestamptz, int) to app_retention;
grant execute on function app.erase_member(uuid, uuid) to app_retention;

insert into app.schema_migrations (version) values ('0005_retention');
