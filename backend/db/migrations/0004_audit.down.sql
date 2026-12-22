-- 0004_audit (API-09). Rollback. DESTROYS the audit log: export it first if it is needed.
-- The immutability trigger is dropped together with the table. 0001 to 0003 are untouched.
drop trigger audit_memberships   on app.memberships;
drop trigger audit_groups        on app.groups;
drop trigger audit_group_members on app.group_members;
drop trigger audit_tenants       on app.tenants;
drop function app.audit_event(text, text, uuid, jsonb);
drop function app.audit_row();
drop table app.audit_log;
drop function app.audit_log_immutable();
delete from app.schema_migrations where version = '0004_audit';
