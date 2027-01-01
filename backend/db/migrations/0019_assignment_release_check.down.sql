-- Rollback of 0019_assignment_release_check. No data is stored by 0019. Run before rolling back 0018.
drop trigger assignments_release_check on app.assignments;
drop function app.assignment_release_check();
delete from app.schema_migrations where version = '0019_assignment_release_check';
