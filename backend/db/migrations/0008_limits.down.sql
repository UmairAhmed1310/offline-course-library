-- 0008_limits (API-10). Rollback. Drops rate counters, limit values and job history
-- (dump app.job_runs first if the backup record matters). No learning data is touched.
-- Roles app_limiter and app_monitor are not dropped.
drop trigger memberships_forget_rate_counters on app.memberships;
drop function app.forget_rate_counters();
drop function app.usage_snapshot();
drop function app.prune_rate_counters();
drop function app.take_rate_limit(text, text, timestamptz);
drop policy events_monitor_read on app.events;
revoke select (tenant_id, received_at) on app.events from app_monitor;
drop table app.job_runs;
drop table app.rate_counters;
drop table app.rate_limits;
revoke usage on schema app from app_limiter, app_monitor;
delete from app.schema_migrations where version = '0008_limits';
