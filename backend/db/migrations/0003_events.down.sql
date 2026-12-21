-- 0003_events (API-07). Rollback. DESTROYS all stored events: take a dump first.
-- 0001 and 0002 are untouched.
drop function app.ingest_events(jsonb);
drop table app.events;
delete from app.schema_migrations where version = '0003_events';
