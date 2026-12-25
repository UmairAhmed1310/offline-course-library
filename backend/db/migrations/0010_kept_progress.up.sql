-- 0010_kept_progress (API-08 / API-11). Up migration. Requires 0001 to 0007 and 0009; not 0008.
-- Owner decision, 24 Dec 2026: course completion is kept after the retention purge removes events.
-- What is kept per learner and release: which items were done and when the server last saw each.
-- No answers, scores, attempts, device ids or device times. Removed by app.erase_member.
-- Events purged BEFORE this migration cannot be recovered.
-- REVIEW NOTE (high tier): no new SECURITY DEFINER function. app_retention may now read the event
-- columns course_id, package_hash, event_type, item_id and outcome. Item ids outlive retention.

create table app.kept_progress (
  tenant_id        uuid        not null,
  membership_id    uuid        not null,
  course_id        text        not null check (length(course_id) between 1 and 100),
  package_hash     text        not null check (package_hash ~ '^sha256:[0-9a-f]{64}$'),
  event_type       text        not null check (event_type in ('lesson_completed', 'activity_completed', 'assessment_completed')),
  item_id          text        not null check (length(item_id) between 1 and 200),
  last_received_at timestamptz not null,
  primary key (tenant_id, membership_id, course_id, package_hash, event_type, item_id),
  foreign key (tenant_id, membership_id) references app.memberships (tenant_id, id) on delete cascade
);
alter table app.kept_progress enable row level security;
alter table app.kept_progress force  row level security;

-- Same readers as events. The request role cannot write.
create policy kept_progress_read on app.kept_progress for select to app_request
  using (tenant_id = app.current_tenant() and (
    app.is_admin()
    or membership_id = app.current_membership()
    or (app.current_member_role() = 'instructor' and membership_id in (
          select gm.membership_id from app.group_members gm where gm.group_id in (select app.my_group_ids())))));
grant select on app.kept_progress to app_request;

create policy kept_progress_ret on app.kept_progress for all to app_retention using (true) with check (true);
grant select, insert, update, delete on app.kept_progress to app_retention;
grant select (course_id, package_hash, event_type, item_id, outcome) on app.events to app_retention;

create or replace function app.purge_expired_events(p_now timestamptz default now(), p_max int default 10000) returns jsonb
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
      returning e.tenant_id, e.membership_id, e.course_id, e.package_hash, e.event_type, e.item_id, e.outcome, e.received_at),
    k as (
      -- Keep which items were done, from exactly the rows removed here (one statement, one snapshot).
      insert into app.kept_progress as p (tenant_id, membership_id, course_id, package_hash, event_type, item_id, last_received_at)
      select d.tenant_id, d.membership_id, d.course_id, d.package_hash, d.event_type, d.item_id, max(d.received_at) from d
       where not exists (select 1 from app.memberships m
                          where m.tenant_id = d.tenant_id and m.id = d.membership_id and m.status = 'erased')
         and d.event_type in ('lesson_completed', 'activity_completed', 'assessment_completed')
         and d.package_hash is not null and d.item_id is not null and d.outcome is distinct from 'skipped'
       group by 1, 2, 3, 4, 5, 6
      on conflict (tenant_id, membership_id, course_id, package_hash, event_type, item_id)
        do update set last_received_at = greatest(p.last_received_at, excluded.last_received_at))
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

create or replace function app.erase_member(p_tenant uuid, p_membership uuid) returns jsonb
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  v_user uuid; v_role text; v_status text; v_events int; v_scrubbed boolean := false;
  v_again boolean; v_links int; v_kept int; v_assigned int;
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
  delete from app.kept_progress p where p.tenant_id = p_tenant and p.membership_id = p_membership;
  get diagnostics v_kept = row_count;
  delete from app.group_members gm where gm.tenant_id = p_tenant and gm.membership_id = p_membership;
  get diagnostics v_links = row_count;
  delete from app.assignments a where a.tenant_id = p_tenant and a.membership_id = p_membership;
  get diagnostics v_assigned = row_count;
  update app.memberships set status = 'erased' where tenant_id = p_tenant and id = p_membership and status <> 'erased';

  if not exists (select 1 from app.memberships o where o.user_id = v_user and o.status <> 'erased') then
    update app.users set auth_subject = 'erased:' || v_user::text, status = 'disabled' where id = v_user and kind = 'person' and (auth_subject not like 'erased:%' or status <> 'disabled');
    v_scrubbed := found;
  end if;

  if v_again and v_events = 0 and v_kept = 0 and v_links = 0 and v_assigned = 0 and not v_scrubbed then
    return jsonb_build_object('already_erased', true);
  end if;

  insert into app.audit_log (tenant_id, actor_membership_id, actor_role, action, entity_type, entity_id, detail)
  values (p_tenant, null, 'system', 'member.erased', 'membership', p_membership,
          jsonb_build_object('events_deleted', v_events, 'identity_scrubbed', v_scrubbed));
  return jsonb_build_object('already_erased', false, 'events_deleted', v_events, 'identity_scrubbed', v_scrubbed);
end $$;

create or replace function app.report_completion(p_assignment uuid default null)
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
        select max(e.at) as last_at from (
          select received_at as at from app.events
           where tenant_id = app.current_tenant() and membership_id = t.membership_id
             and course_id = t.course_id and package_hash = t.package_hash
          union all
          select last_received_at from app.kept_progress
           where tenant_id = app.current_tenant() and membership_id = t.membership_id
             and course_id = t.course_id and package_hash = t.package_hash) e) ev on true
      left join lateral (
        select count(distinct (e.event_type, e.item_id)) as done from (
          select event_type, item_id, outcome from app.events
           where tenant_id = app.current_tenant() and membership_id = t.membership_id
             and course_id = t.course_id and package_hash = t.package_hash
          union all
          select event_type, item_id, null from app.kept_progress
           where tenant_id = app.current_tenant() and membership_id = t.membership_id
             and course_id = t.course_id and package_hash = t.package_hash) e
         where e.event_type in ('lesson_completed', 'activity_completed', 'assessment_completed')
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

create or replace function app.report_module_progress(p_assignment uuid)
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
               and e.outcome is distinct from 'skipped')
           or exists (
            select 1 from app.kept_progress p
             where p.tenant_id = app.current_tenant() and p.membership_id = t.membership_id
               and p.course_id = t.course_id and p.package_hash = t.package_hash
               and p.item_id = i.v ->> 'item_id' and p.event_type = (i.v ->> 'kind') || '_completed')))::int,
         count(*)::int
    from app.report_targets(p_assignment) t
    join app.release_outlines o on o.tenant_id = app.current_tenant() and o.package_hash = t.package_hash and o.course_id = t.course_id
    cross join lateral jsonb_array_elements(o.items) i(v)
   where t.assignment_id = p_assignment
   group by t.membership_id, i.v ->> 'module_id'
   order by t.membership_id, i.v ->> 'module_id';
end $$;

insert into app.schema_migrations (version) values ('0010_kept_progress');
