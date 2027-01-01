-- 0018_package_registry (API-05). Up migration. Requires 0001 to 0004.
-- Where signed course releases are kept, and which tenants may download which course (ADR-0004).
-- Test data only until the restore drill in ADR-0001 section 4A has passed.
--
-- REVIEW NOTE (high tier): no new SECURITY DEFINER function. New NOLOGIN role app_publisher, used only
-- by the operator command ops/registry.js. The database does NOT check signatures: the command does,
-- and every client must verify again. Asset files are not stored here (no object storage yet).

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_publisher') then
    create role app_publisher nologin nosuperuser nobypassrls;
  end if;
end $$;
grant usage on schema app to app_publisher;

-- One row per signed statement. Releases belong to the platform, not to a tenant. Never changed or
-- deleted: a withdrawal is a new signed statement with a higher sequence.
create table app.releases (
  course_id      text        not null check (course_id ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  sequence       bigint      not null check (sequence between 1 and 9007199254740991),
  course_version text        not null check (course_version ~ '^[0-9]{1,4}[.][0-9]{1,4}$'),
  status         text        not null check (status in ('current', 'withdrawn')),
  min_runtime    int         not null check (min_runtime between 1 and 1000000),
  key_id         text        not null check (length(key_id) between 1 and 100),
  issued_at      timestamptz not null,
  envelope       jsonb       not null check (octet_length(envelope::text) <= 16384),
  manifest       bytea       not null check (octet_length(manifest) between 1 and 1048576),
  package_hash   text        not null check (package_hash = 'sha256:' || encode(sha256(manifest), 'hex')),
  published_at   timestamptz not null default now(),
  primary key (course_id, sequence)
);

create table app.course_entitlements (
  tenant_id  uuid        not null references app.tenants (id) on delete restrict,
  id         uuid        not null default gen_random_uuid(),
  course_id  text        not null check (course_id ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (tenant_id, course_id)
);

alter table app.releases enable row level security;
alter table app.releases force  row level security;
alter table app.course_entitlements enable row level security;
alter table app.course_entitlements force  row level security;

-- Members of a tenant see their tenant's entitlements and the releases of the courses it may use.
create policy course_entitlements_read on app.course_entitlements for select to app_request
  using (tenant_id = app.current_tenant() and app.current_membership() is not null);
create policy releases_read on app.releases for select to app_request
  using (app.current_membership() is not null and exists (select 1 from app.course_entitlements e
         where e.tenant_id = app.current_tenant() and e.course_id = releases.course_id and e.revoked_at is null));
grant select on app.releases, app.course_entitlements to app_request;

create policy releases_pub_read   on app.releases for select to app_publisher using (true);
create policy releases_pub_insert on app.releases for insert to app_publisher with check (published_at = now());
create policy entitlements_pub_read   on app.course_entitlements for select to app_publisher using (true);
create policy entitlements_pub_insert on app.course_entitlements for insert to app_publisher with check (revoked_at is null);
create policy entitlements_pub_update on app.course_entitlements for update to app_publisher using (true) with check (true);
grant select, insert on app.releases to app_publisher;
grant select on app.course_entitlements to app_publisher;
grant insert (tenant_id, course_id) on app.course_entitlements to app_publisher;
grant update (revoked_at) on app.course_entitlements to app_publisher;

-- A sequence only goes up. The lock makes two publishers of one course take turns.
create function app.releases_guard() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if tg_op <> 'INSERT' then raise exception 'releases are immutable' using errcode = '42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('release:' || new.course_id, 0));
  if exists (select 1 from app.releases r where r.course_id = new.course_id and r.sequence >= new.sequence) then
    raise exception 'sequence is not higher than the published one' using errcode = 'OL004';
  end if;
  return new;
end $$;
create trigger releases_insert_guard before insert on app.releases for each row execute function app.releases_guard();
create trigger releases_no_change before update or delete on app.releases for each row execute function app.releases_guard();
create function app.releases_no_truncate() returns trigger
  language plpgsql set search_path = ''
as $$ begin raise exception 'releases are immutable' using errcode = '42501'; end $$;
create trigger releases_truncate_guard before truncate on app.releases for each statement execute function app.releases_no_truncate();

-- Granting and revoking go into the tenant's audit log. It runs as the publisher, who may add only
-- these two actions, with no member as actor.
create policy audit_publisher_insert on app.audit_log for insert to app_publisher
  with check (actor_membership_id is null and actor_role = 'system' and occurred_at = now()
    and action in ('course_entitlement.granted', 'course_entitlement.revoked'));
grant insert (tenant_id, actor_role, action, entity_type, entity_id, detail) on app.audit_log to app_publisher;

create function app.audit_entitlement() returns trigger
  language plpgsql security invoker set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (old.revoked_at is null) = (new.revoked_at is null) then return null; end if;
  insert into app.audit_log (tenant_id, actor_role, action, entity_type, entity_id, detail)
  values (new.tenant_id, 'system',
          case when new.revoked_at is null then 'course_entitlement.granted' else 'course_entitlement.revoked' end,
          'course_entitlement', new.id, jsonb_build_object('course_id', new.course_id));
  return null;
end $$;
create trigger audit_course_entitlements after insert or update on app.course_entitlements
  for each row execute function app.audit_entitlement();

revoke all on function app.releases_guard(), app.releases_no_truncate(), app.audit_entitlement() from public;

insert into app.schema_migrations (version) values ('0018_package_registry');
