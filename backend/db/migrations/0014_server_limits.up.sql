-- 0014_server_limits (API-10 / API-11). Up migration. Requires 0008.
-- Two limits the HTTP server needs. Starting values, NOT measured.
--   user_request:  per signed-in user, before tenant membership is looked up, so that refused
--                  requests are counted too.
--   tenant_export: an export reads everything a tenant holds.
insert into app.rate_limits values
  ('user_request', 'id', 240, 60),
  ('tenant_export', 'id', 5, 3600);
insert into app.schema_migrations (version) values ('0014_server_limits');
