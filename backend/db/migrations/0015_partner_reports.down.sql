-- 0015_partner_reports. Rollback. No data is stored by 0015, so nothing is lost; partner
-- accounts can no longer read reports. Run before rolling back 0007.
drop function app.partner_report_completion(uuid);
drop function app.partner_report_module_progress(uuid);
drop function app.partner_report_assessment(uuid);
drop function app.partner_report_sync_health();
drop function app.require_partner();

create or replace function app.require_staff() returns void
  language plpgsql stable security invoker set search_path = ''
as $$
begin
  if app.current_tenant() is null or app.current_membership() is null
     or not (app.is_admin() or coalesce(app.current_member_role() = 'instructor', false)) then
    raise exception 'reports are for admins and instructors' using errcode = '42501';
  end if;
end $$;

revoke execute on function app.current_tenant(), app.require_staff(), app.report_targets(uuid),
  app.report_completion(uuid), app.report_module_progress(uuid), app.report_assessment(uuid),
  app.report_sync_health() from app_definer;
drop policy groups_partner_report on app.groups;
drop policy assignments_partner_report on app.assignments;
drop policy release_outlines_partner_report on app.release_outlines;
drop policy events_partner_report on app.events;
drop policy kept_progress_partner_report on app.kept_progress;
revoke select on app.groups, app.assignments, app.release_outlines, app.events, app.kept_progress from app_definer;
delete from app.schema_migrations where version = '0015_partner_reports';
