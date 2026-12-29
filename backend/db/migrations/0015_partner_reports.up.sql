-- 0015_partner_reports (INT-05, third slice). Up migration. Requires 0001 to 0012.
-- A partner system account (role integration) may READ the four staff reports of its own tenant.
-- It gets no write and no new direct table access: app_request's policies are unchanged.
-- Test data only until the restore drill in ADR-0001 section 4A has passed.
--
-- REVIEW NOTE (high tier): adds four SECURITY DEFINER functions (app.partner_report_*), owned by
-- app_definer, search_path empty, not executable by PUBLIC, each refusing every role but
-- integration. app_definer gets SELECT on five more tables, limited by policy to the current
-- tenant while the request role is integration. require_staff now also lets integration pass
-- when it is running as app_definer, that is, inside one of those four functions.
-- A later migration that makes a report read another table must grant it to app_definer too,
-- or the partner report fails with "permission denied" (closed, not open).

grant select on app.groups, app.assignments, app.release_outlines, app.events, app.kept_progress to app_definer;
create policy groups_partner_report on app.groups for select to app_definer
  using (tenant_id = app.current_tenant() and app.current_member_role() = 'integration');
create policy assignments_partner_report on app.assignments for select to app_definer
  using (tenant_id = app.current_tenant() and app.current_member_role() = 'integration');
create policy release_outlines_partner_report on app.release_outlines for select to app_definer
  using (tenant_id = app.current_tenant() and app.current_member_role() = 'integration');
create policy events_partner_report on app.events for select to app_definer
  using (tenant_id = app.current_tenant() and app.current_member_role() = 'integration');

create policy kept_progress_partner_report on app.kept_progress for select to app_definer
  using (tenant_id = app.current_tenant() and app.current_member_role() = 'integration');

create or replace function app.require_staff() returns void
  language plpgsql stable security invoker set search_path = ''
as $$
begin
  if app.current_tenant() is null or app.current_membership() is null
     or not (app.is_admin()
             or coalesce(app.current_member_role() = 'instructor', false)
             or (coalesce(app.current_member_role() = 'integration', false) and current_user = 'app_definer')) then
    raise exception 'reports are for admins and instructors' using errcode = '42501';
  end if;
end $$;

grant execute on function app.current_tenant(), app.require_staff(), app.report_targets(uuid),
  app.report_completion(uuid), app.report_module_progress(uuid), app.report_assessment(uuid),
  app.report_sync_health() to app_definer;

create function app.require_partner() returns void
  language plpgsql stable security invoker set search_path = ''
as $$
begin
  if app.current_tenant() is null or app.current_membership() is null
     or app.current_member_role() is distinct from 'integration' then
    raise exception 'for partner system accounts only' using errcode = '42501';
  end if;
end $$;
revoke all on function app.require_partner() from public;
grant execute on function app.require_partner() to app_definer;

create function app.partner_report_completion(p_assignment uuid default null)
  returns table (assignment_id uuid, membership_id uuid, course_id text, course_version text, due_at timestamptz,
                 status text, items_done int, items_total int, last_activity_at timestamptz,
                 other_release_activity boolean, overdue boolean)
  language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_partner();
  return query select * from app.report_completion(p_assignment);
end $$;
alter function app.partner_report_completion(uuid) owner to app_definer;
revoke all on function app.partner_report_completion(uuid) from public;
grant execute on function app.partner_report_completion(uuid) to app_request;

create function app.partner_report_module_progress(p_assignment uuid)
  returns table (membership_id uuid, module_id text, items_done int, items_total int)
  language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_partner();
  return query select * from app.report_module_progress(p_assignment);
end $$;
alter function app.partner_report_module_progress(uuid) owner to app_definer;
revoke all on function app.partner_report_module_progress(uuid) from public;
grant execute on function app.partner_report_module_progress(uuid) to app_request;

create function app.partner_report_assessment(p_assignment uuid)
  returns table (item_id text, learners int, attempts int, correct int, incorrect int, partial int)
  language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_partner();
  return query select * from app.report_assessment(p_assignment);
end $$;
alter function app.partner_report_assessment(uuid) owner to app_definer;
revoke all on function app.partner_report_assessment(uuid) from public;
grant execute on function app.partner_report_assessment(uuid) to app_request;

create function app.partner_report_sync_health()
  returns table (membership_id uuid, last_synced_at timestamptz, events_7d int, devices_7d int, max_delay_seconds_7d bigint)
  language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_partner();
  return query select * from app.report_sync_health();
end $$;
alter function app.partner_report_sync_health() owner to app_definer;
revoke all on function app.partner_report_sync_health() from public;
grant execute on function app.partner_report_sync_health() to app_request;

insert into app.schema_migrations (version) values ('0015_partner_reports');
