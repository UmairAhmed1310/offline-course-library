-- Rollback of 0017_membership_guards. Changes no data. Stop the server first: without this, its
-- member routes let an admin make admins and let the last owner step down.
drop trigger memberships_rules on app.memberships;
drop function app.membership_rules();
delete from app.schema_migrations where version = '0017_membership_guards';
