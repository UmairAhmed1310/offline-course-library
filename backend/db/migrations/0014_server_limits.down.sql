-- Rollback of 0014_server_limits. Removes the two limits and their counters. Stop the server
-- first: with a limit missing it refuses requests.
delete from app.rate_limits where name in ('user_request', 'tenant_export');
delete from app.schema_migrations where version = '0014_server_limits';
