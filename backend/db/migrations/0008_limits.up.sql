-- 0008_limits (API-10, database part). Up migration. Requires 0001 to 0005.
-- Does not depend on 0006 or 0007. Test data only until the restore drill has passed.
-- Request rate limits (threat model AV-1), job heartbeats and a usage snapshot (AV-4).
--
-- REVIEW NOTE (high tier): no new SECURITY DEFINER function. Two new NOLOGIN roles:
--   app_limiter  counts requests. Used by the API server only, in its OWN transaction, so that a
--                request that later fails or rolls back is still counted.
--   app_monitor  reads what the usage totals need and records job results (backup, drill, purge).
-- The request role gets nothing here.
--
-- NOT here: the HTTP server that calls the limiter, request body size at HTTP level, CDN and cache
-- metrics, a scheduler, sending an alert to anyone, a dashboard screen, client back-off.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_limiter') then
    create role app_limiter nologin nosuperuser nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'app_monitor') then
    create role app_monitor nologin nosuperuser nobypassrls;
  end if;
end $$;
grant usage on schema app to app_limiter, app_monitor;

-- Limits are changed by a migration or an operator, never by a request.
create table app.rate_limits (
  name           text primary key check (name ~ '^[a-z_]{3,40}$'),
  key_kind       text not null check (key_kind in ('id', 'address_hash')),
  max_hits       int  not null check (max_hits between 1 and 1000000),
  window_seconds int  not null check (window_seconds between 1 and 86400)
);
-- Starting values, NOT measured. Sized for one pilot institution of 30 to 50 learners, where a
-- whole class may share one network address.
insert into app.rate_limits values
  ('member_request', 'id', 120, 60),
  ('member_sync',    'id', 30, 60),
  ('tenant_request', 'id', 3000, 60),
  ('address_signin', 'address_hash', 100, 900);

-- Fixed windows. The key is a membership or tenant id, or a keyed hash of a network address.
-- A raw address or email is refused by the function below.
create table app.rate_counters (
  name         text        not null references app.rate_limits (name) on delete cascade,
  key          text        not null check (length(key) between 36 and 64),
  window_start timestamptz not null,
  hits         bigint      not null default 1 check (hits >= 1),
  refused      bigint      not null default 0 check (refused >= 0),
  primary key (name, key, window_start)
);
create index rate_counters_window_idx on app.rate_counters (window_start);

create table app.job_runs (
  id          bigint generated always as identity primary key,
  job         text        not null check (job in ('backup', 'restore_drill', 'retention_purge')),
  finished_at timestamptz not null default now(),
  ok          boolean     not null
);
create index job_runs_job_idx on app.job_runs (job, finished_at);

alter table app.rate_limits   enable row level security;
alter table app.rate_limits   force  row level security;
alter table app.rate_counters enable row level security;
alter table app.rate_counters force  row level security;
alter table app.job_runs      enable row level security;
alter table app.job_runs      force  row level security;

create policy rate_limits_read on app.rate_limits for select to app_limiter, app_monitor using (true);
create policy rate_counters_limit_read on app.rate_counters for select to app_limiter, app_monitor, app_retention using (true);
create policy rate_counters_limit_insert on app.rate_counters for insert to app_limiter with check (true);
create policy rate_counters_limit_update on app.rate_counters for update to app_limiter using (true) with check (true);
-- Only windows older than one day, or the counters of an erased member, can be deleted.
create policy rate_counters_prune on app.rate_counters for delete to app_retention
  using (window_start < now() - interval '1 day'
    or key in (select m.id::text from app.memberships m where m.status = 'erased'));
create policy job_runs_read on app.job_runs for select to app_monitor using (true);
-- A job time in the future would hide every later failure, so it is refused.
create policy job_runs_insert on app.job_runs for insert to app_monitor
  with check (finished_at <= now() + interval '5 minutes');

grant select on app.rate_limits to app_limiter, app_monitor;
grant select, insert, update on app.rate_counters to app_limiter;
grant select, delete on app.rate_counters to app_retention;
grant select (name, window_start, refused) on app.rate_counters to app_monitor;
grant select, insert on app.job_runs to app_monitor;
-- For the totals: the monitor can read each event's tenant and arrival time, not who or what.
grant select (tenant_id, received_at) on app.events to app_monitor;
create policy events_monitor_read on app.events for select to app_monitor using (true);

-- Count one request. Returns {allowed, remaining, retry_after_seconds}. An unknown limit name or
-- a malformed key raises an error: the caller must refuse the request (fail closed).
-- p_now exists for tests; more than one minute in the future is refused.
create function app.take_rate_limit(p_name text, p_key text, p_now timestamptz default now()) returns jsonb
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  v_rule app.rate_limits%rowtype; v_start timestamptz; v_hits bigint; v_allowed boolean;
begin
  if p_now is null or p_now > now() + interval '1 minute' then raise exception 'invalid_time'; end if;
  select * into v_rule from app.rate_limits r where r.name = p_name;
  if not found then raise exception 'unknown_rate_limit'; end if;
  if p_key is null
     or (v_rule.key_kind = 'id' and p_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
     or (v_rule.key_kind = 'address_hash' and p_key !~ '^[0-9a-f]{64}$')
  then raise exception 'invalid_rate_key'; end if;

  v_start := to_timestamp(floor(extract(epoch from p_now) / v_rule.window_seconds) * v_rule.window_seconds);
  insert into app.rate_counters as c (name, key, window_start) values (p_name, p_key, v_start)
  on conflict (name, key, window_start) do update
    set hits = c.hits + 1,
        refused = c.refused + case when c.hits >= v_rule.max_hits then 1 else 0 end
  returning c.hits into v_hits;

  v_allowed := v_hits <= v_rule.max_hits;
  return jsonb_build_object(
    'allowed', v_allowed,
    'remaining', greatest(v_rule.max_hits - v_hits, 0),
    'retry_after_seconds', case when v_allowed then 0 else
      greatest(ceil(extract(epoch from v_start) + v_rule.window_seconds - extract(epoch from p_now))::int, 1) end);
end $$;

-- Remove old counter windows. Keeps two days so that the 24 hour refusal total stays correct.
create function app.prune_rate_counters() returns int
  language plpgsql volatile security invoker set search_path = ''
as $$
declare v_n int;
begin
  delete from app.rate_counters where window_start < now() - interval '2 days';
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- Erasing a member (app.erase_member, 0005) also removes that member's counters. It is skipped for
-- the request role, which has no access to counters; its rows age out instead.
create function app.forget_rate_counters() returns trigger
  language plpgsql security invoker set search_path = ''
as $$
begin
  delete from app.rate_counters where key = new.id::text;
  return null;
end $$;
revoke all on function app.forget_rate_counters() from public;
create trigger memberships_forget_rate_counters after update of status on app.memberships
  for each row when (new.status = 'erased' and old.status is distinct from 'erased' and current_user <> 'app_request')
  execute function app.forget_rate_counters();

-- Totals for the alert rules. No names, no learner ids; tenant ids only for the five busiest.
create function app.usage_snapshot() returns jsonb
  language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'taken_at', now(),
    'db_bytes', pg_catalog.pg_database_size(pg_catalog.current_database()),
    'events_total', (select count(*) from app.events),
    'events_24h', (select count(*) from app.events e where e.received_at > now() - interval '24 hours'),
    'top_tenants_24h', (select coalesce(jsonb_agg(jsonb_build_object('tenant_id', x.tenant_id, 'events', x.n) order by x.n desc, x.tenant_id), '[]'::jsonb)
        from (select e.tenant_id, count(*) n from app.events e where e.received_at > now() - interval '24 hours'
              group by e.tenant_id order by n desc, e.tenant_id limit 5) x),
    'refused_24h', (select coalesce(jsonb_object_agg(y.name, y.n), '{}'::jsonb)
        from (select c.name, sum(c.refused) n from app.rate_counters c
              where c.window_start > now() - interval '24 hours' group by c.name having sum(c.refused) > 0) y),
    'last_backup_ok_at', (select max(j.finished_at) from app.job_runs j where j.job = 'backup' and j.ok),
    'last_restore_drill_ok_at', (select max(j.finished_at) from app.job_runs j where j.job = 'restore_drill' and j.ok),
    'last_retention_purge_ok_at', (select max(j.finished_at) from app.job_runs j where j.job = 'retention_purge' and j.ok),
    'failed_jobs', (select coalesce(jsonb_agg(l.job order by l.job), '[]'::jsonb)
        from (select distinct on (j.job) j.job, j.ok from app.job_runs j order by j.job, j.finished_at desc, j.id desc) l
        where not l.ok))
$$;

revoke all on function app.take_rate_limit(text, text, timestamptz) from public;
revoke all on function app.prune_rate_counters() from public;
revoke all on function app.usage_snapshot() from public;
grant execute on function app.take_rate_limit(text, text, timestamptz) to app_limiter;
grant execute on function app.prune_rate_counters() to app_retention;
grant execute on function app.usage_snapshot() to app_monitor;

insert into app.schema_migrations (version) values ('0008_limits');
