-- Rollback of 0012_tenant_export. Removes the export function only; no data changes.
drop function app.export_tenant();
delete from app.schema_migrations where version = '0012_tenant_export';
