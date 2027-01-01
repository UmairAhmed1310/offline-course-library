-- 0019_assignment_release_check (API-05 / API-06). Up migration. Requires 0006 and 0018.
-- A new assignment must name a release that is published, current, not covered by a withdrawal, and of
-- a course the tenant has been granted. Rows made before this stay as they are.
--
-- It applies to the request role only, so that a restore of old assignments by the database owner is not
-- refused. It runs as the caller: row security on app.releases already limits it to granted courses.

create function app.assignment_release_check() returns trigger
  language plpgsql security invoker set search_path = ''
as $$
begin
  if current_user = 'app_request' and not exists (
    select 1 from app.releases r
     where r.course_id = new.course_id and r.sequence = new.release_sequence
       and r.course_version = new.course_version and r.package_hash = new.package_hash and r.status = 'current'
       and not exists (select 1 from app.releases w
                        where w.course_id = r.course_id and w.status = 'withdrawn' and w.sequence > r.sequence)) then
    raise exception 'release is not available to this organisation' using errcode = 'OL005';
  end if;
  return new;
end $$;
create trigger assignments_release_check before insert on app.assignments
  for each row execute function app.assignment_release_check();
revoke all on function app.assignment_release_check() from public;

insert into app.schema_migrations (version) values ('0019_assignment_release_check');
