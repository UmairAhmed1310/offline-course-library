-- 0001_tenant_membership (API-02). Rollback. DESTROYS all rows in these tables:
-- take a dump first (see backend/db/README.md). Roles are left in place because they may be
-- granted elsewhere; drop them by hand only if nothing else uses them.
drop schema app cascade;
