-- 0007_reporting (API-08, database part). Up migration. Requires 0001 to 0006.
-- Basic reports for staff: assignment completion, module progress, assessment summary and sync
-- health. Test data only until the restore drill in ADR-0001 section 4A has passed.
--
-- Nothing derived is stored: every report is computed from assignments, memberships and events
-- when asked, so erasure and retention (0005, 0006) need no change. The one new table holds the
-- item list of a course release (no personal data), because events alone cannot say how many
-- items a course has. Without it, completion is reported as unknown, never guessed.
--
-- REVIEW NOTE (high tier): no new SECURITY DEFINER function; the definer list stays at four.
-- audit_row (definer) is replaced to add the table release_outlines. Every report function runs
-- as the caller, so row security applies, and refuses learners and integrations.
--
-- NOT here: the HTTP endpoint, package publishing (API-05 does not register outlines yet),
-- stored snapshots, rejected-event counts (rejected events are not stored).

create table app.release_outlines (
  tenant_id    uuid        not null references app.tenants (id) on delete restrict,
  id           uuid        not null default gen_random_uuid(),
  package_hash text        not null check (package_hash ~ '^sha256:[0-9a-f]{64}$'),
  course_id    text        not null check (course_id ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  -- [{"item_id": "...", "module_id": "...", "kind": "lesson" | "activity" | "assessment"}, ...]
  items        jsonb       not null,
  item_count   int         generated always as (jsonb_array_length(items)) stored,
  created_at   timestamptz not null default now(),
  primary key (tenant_id, id),
  unique (tenant_id, package_hash, course_id)
);
alter table app.release_outlines enable row level security;
alter table app.release_outlines force  row level security;
create policy release_outlines_read on app.release_outlines for select to app_request
  using (tenant_id = app.current_tenant() and (app.is_admin() or app.current_member_role() = 'instructor'));
create policy release_outlines_insert on app.release_outlines for insert to app_request
  with check (tenant_id = app.current_tenant() and app.is_admin());
create policy release_outlines_delete on app.release_outlines for delete to app_request
  using (tenant_id = app.current_tenant() and app.is_admin());
-- No update: a release is immutable. A wrong outline is deleted and registered again (both audited).
grant select, delete on app.release_outlines to app_request;
grant insert (tenant_id, package_hash, course_id, items) on app.release_outlines to app_request;

create function app.release_outline_guard() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if jsonb_typeof(new.items) is distinct from 'array' then
    raise exception 'invalid_outline: items must be a list' using errcode = '23514';
  end if;
  if jsonb_array_length(new.items) not between 1 and 5000 or octet_length(new.items::text) > 1048576 then
    raise exception 'invalid_outline: 1 to 5000 items, at most 1 MiB' using errcode = '23514';
  end if;
  if exists (
       select 1 from jsonb_array_elements(new.items) e(v)
        where case when jsonb_typeof(v) <> 'object' then true
                   else (select count(*) from jsonb_object_keys(v)) <> 3
                     or jsonb_typeof(v -> 'item_id') is distinct from 'string'
                     or jsonb_typeof(v -> 'module_id') is distinct from 'string'
                     or jsonb_typeof(v -> 'kind') is distinct from 'string'
                     or length(v ->> 'item_id') not between 1 and 200
                     or length(v ->> 'module_id') not between 1 and 200
                     or (v ->> 'kind') not in ('lesson', 'activity', 'assessment')
              end) then
    raise exception 'invalid_outline: each item needs item_id, module_id and kind only' using errcode = '23514';
  end if;
  if (select count(distinct v ->> 'item_id') from jsonb_array_elements(new.items) e(v)) <> jsonb_array_length(new.items) then
    raise exception 'invalid_outline: item_id must be unique' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger release_outlines_guard before insert on app.release_outlines
  for each row execute function app.release_outline_guard();

-- Audit: who registered or removed an outline (ids, release and item count, not the item list).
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
create trigger audit_release_outlines after insert or delete on app.release_outlines
  for each row execute function app.audit_row();

-- Reports are for staff. Admins see the tenant; instructors see what row security already lets
-- them see (their own groups and those groups' members).
create function app.require_staff() returns void
  language plpgsql stable security invoker set search_path = ''
as $$
begin
  if app.current_tenant() is null or app.current_membership() is null
     or not (app.is_admin() or coalesce(app.current_member_role() = 'instructor', false)) then
    raise exception 'reports are for admins and instructors' using errcode = '42501';
  end if;
end $$;

-- Who has to do what: one row per active assignment and learner. A group assignment covers the
-- learners (role learner, invited or active) of an active group; a direct one covers that person.
create function app.report_targets(p_assignment uuid default null)
  returns table (assignment_id uuid, membership_id uuid, course_id text, course_version text, package_hash text, due_at timestamptz)
  language sql stable security invoker set search_path = ''
as $$
  select a.id, m.id, a.course_id, a.course_version, a.package_hash, a.due_at
    from app.assignments a
    join app.memberships m on m.tenant_id = a.tenant_id and m.id = a.membership_id
   where a.tenant_id = app.current_tenant() and a.status = 'active' and m.status in ('invited', 'active')
     and (p_assignment is null or a.id = p_assignment)
  union all
  select a.id, m.id, a.course_id, a.course_version, a.package_hash, a.due_at
    from app.assignments a
    join app.groups g on g.tenant_id = a.tenant_id and g.id = a.group_id and g.status = 'active'
    join app.group_members gm on gm.tenant_id = g.tenant_id and gm.group_id = g.id
    join app.memberships m on m.tenant_id = gm.tenant_id and m.id = gm.membership_id
   where a.tenant_id = app.current_tenant() and a.status = 'active' and m.status in ('invited', 'active') and m.role = 'learner'
     and (p_assignment is null or a.id = p_assignment)
$$;

-- Assignment completion. An item is done when the learner has a matching *_completed event for
-- this release (course id and package hash) with an outcome other than 'skipped'.
--   status: not_started | in_progress | completed. Without an outline, items_total is null,
--   status never says completed and overdue is null (unknown).
create function app.report_completion(p_assignment uuid default null)
  returns table (assignment_id uuid, membership_id uuid, course_id text, course_version text, due_at timestamptz,
                 status text, items_done int, items_total int, last_activity_at timestamptz,
                 other_release_activity boolean, overdue boolean)
  language plpgsql stable security invoker set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_staff();
  return query
  with t as (select * from app.report_targets(p_assignment)),
  x as (
    select t.*, o.item_count as total,
           ev.last_at, coalesce(d.done, 0)::int as done,
           exists (select 1 from app.events e where e.tenant_id = app.current_tenant() and e.membership_id = t.membership_id
                     and e.course_id = t.course_id and e.package_hash is not null and e.package_hash <> t.package_hash) as other_release
      from t
      left join app.release_outlines o on o.tenant_id = app.current_tenant() and o.package_hash = t.package_hash and o.course_id = t.course_id
      left join lateral (
        select max(e.received_at) as last_at from app.events e
         where e.tenant_id = app.current_tenant() and e.membership_id = t.membership_id
           and e.course_id = t.course_id and e.package_hash = t.package_hash) ev on true
      left join lateral (
        select count(distinct (e.event_type, e.item_id)) as done from app.events e
         where e.tenant_id = app.current_tenant() and e.membership_id = t.membership_id
           and e.course_id = t.course_id and e.package_hash = t.package_hash
           and e.event_type in ('lesson_completed', 'activity_completed', 'assessment_completed')
           and e.item_id is not null and e.outcome is distinct from 'skipped'
           and (o.items is null or exists (
                 select 1 from jsonb_array_elements(o.items) i(v)
                  where v ->> 'item_id' = e.item_id and (v ->> 'kind') || '_completed' = e.event_type))) d on true
  ),
  y as (
    select x.*, case when x.total is not null and x.done >= x.total then 'completed'
                     when x.last_at is not null then 'in_progress'
                     else 'not_started' end as state
      from x
  )
  select y.assignment_id, y.membership_id, y.course_id, y.course_version, y.due_at,
         y.state, y.done, y.total, y.last_at, y.other_release,
         case when y.total is null then null else coalesce(y.due_at < now() and y.state <> 'completed', false) end
    from y
   order by y.course_id, y.assignment_id, y.membership_id;
end $$;

-- Module progress for one assignment. Returns nothing when the release has no outline.
create function app.report_module_progress(p_assignment uuid)
  returns table (membership_id uuid, module_id text, items_done int, items_total int)
  language plpgsql stable security invoker set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_staff();
  return query
  select t.membership_id, i.v ->> 'module_id',
         (count(*) filter (where exists (
            select 1 from app.events e
             where e.tenant_id = app.current_tenant() and e.membership_id = t.membership_id
               and e.course_id = t.course_id and e.package_hash = t.package_hash
               and e.item_id = i.v ->> 'item_id' and e.event_type = (i.v ->> 'kind') || '_completed'
               and e.outcome is distinct from 'skipped')))::int,
         count(*)::int
    from app.report_targets(p_assignment) t
    join app.release_outlines o on o.tenant_id = app.current_tenant() and o.package_hash = t.package_hash and o.course_id = t.course_id
    cross join lateral jsonb_array_elements(o.items) i(v)
   where t.assignment_id = p_assignment
   group by t.membership_id, i.v ->> 'module_id'
   order by t.membership_id, i.v ->> 'module_id';
end $$;

-- Assessment summary for one assignment, per item (item_id null = a whole assessment). Counts
-- every attempt: assessment_completed events and any event in mode 'assessment' with a score
-- outcome. These are results reported by devices: practice evidence, not official grades.
create function app.report_assessment(p_assignment uuid)
  returns table (item_id text, learners int, attempts int, correct int, incorrect int, partial int)
  language plpgsql stable security invoker set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_staff();
  return query
  select e.item_id, count(distinct e.membership_id)::int, count(*)::int,
         (count(*) filter (where e.outcome = 'correct'))::int,
         (count(*) filter (where e.outcome = 'incorrect'))::int,
         (count(*) filter (where e.outcome = 'partial'))::int
    from app.report_targets(p_assignment) t
    join app.events e on e.tenant_id = app.current_tenant() and e.membership_id = t.membership_id
     and e.course_id = t.course_id and e.package_hash = t.package_hash
   where t.assignment_id = p_assignment
     and (e.event_type = 'assessment_completed' or e.mode = 'assessment')
     and e.outcome in ('correct', 'incorrect', 'partial')
   group by e.item_id
   order by e.item_id;
end $$;

-- Sync health: for each learner the caller may see, when the server last received something and
-- how late it arrived. A null last_synced_at means never. Delay is server time minus device
-- time (device clocks are not trusted; a negative value means the device clock runs ahead).
create function app.report_sync_health()
  returns table (membership_id uuid, last_synced_at timestamptz, events_7d int, devices_7d int, max_delay_seconds_7d bigint)
  language plpgsql stable security invoker set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_staff();
  return query
  select m.id, max(e.received_at),
         (count(e.event_id) filter (where e.received_at >= now() - interval '7 days'))::int,
         (count(distinct e.device_id) filter (where e.received_at >= now() - interval '7 days'))::int,
         (max(extract(epoch from (e.received_at - e.occurred_at))) filter (where e.received_at >= now() - interval '7 days'))::bigint
    from app.memberships m
    left join app.events e on e.tenant_id = m.tenant_id and e.membership_id = m.id
   where m.tenant_id = app.current_tenant() and m.role = 'learner' and m.status = 'active'
   group by m.id
   order by max(e.received_at) nulls first, m.id;
end $$;

revoke all on function app.require_staff(), app.report_targets(uuid), app.report_completion(uuid),
  app.report_module_progress(uuid), app.report_assessment(uuid), app.report_sync_health() from public;
grant execute on function app.require_staff(), app.report_targets(uuid), app.report_completion(uuid),
  app.report_module_progress(uuid), app.report_assessment(uuid), app.report_sync_health() to app_request;

insert into app.schema_migrations (version) values ('0007_reporting');
