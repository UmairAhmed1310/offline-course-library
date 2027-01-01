-- Rollback of 0018_package_registry. Destroys the published releases and the entitlements: publish the
-- signed files again and grant again after re-applying. Audit entries stay. Stop the server first.
drop table app.releases;
drop table app.course_entitlements;
drop function app.releases_guard();
drop function app.releases_no_truncate();
drop function app.audit_entitlement();
drop policy audit_publisher_insert on app.audit_log;
revoke insert (tenant_id, actor_role, action, entity_type, entity_id, detail) on app.audit_log from app_publisher;
revoke usage on schema app from app_publisher;
delete from app.schema_migrations where version = '0018_package_registry';
