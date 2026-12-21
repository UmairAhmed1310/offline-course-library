-- 0001_tenant_membership (API-02). Up migration.
-- Tenants, users, memberships, groups/classes. Row level security on every table.
-- Design rules: see backend/db/README.md and docs/adr/ADR-0001-backend-and-hosting.md.
-- Test data only until the restore drill in ADR-0001 section 4A has passed.

create schema if not exists app;

-- Roles used at run time. NOLOGIN: the deployment grants them to the connection role.
-- Neither is a superuser, an owner of any table, or BYPASSRLS (checked by tests).
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_request') then
    create role app_request nologin nosuperuser nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'app_identity') then
    create role app_identity nologin nosuperuser nobypassrls;
  end if;
end $$;

create table app.schema_migrations (
  version    text primary key,
  applied_at timestamptz not null default now()
);

-- The tenant for the current transaction. Set by the API from the verified token and
-- server-side membership, with set_config('app.tenant_id', <uuid>, true) (transaction local).
-- No context, or an empty one, gives NULL and every tenant policy then matches nothing.
-- A malformed value raises an error, which also fails closed.
create function app.current_tenant() returns uuid
  language sql stable
as $$ select nullif(current_setting('app.tenant_id', true), '')::uuid $$;

create table app.tenants (
  id         uuid primary key default gen_random_uuid(),
  slug       text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  name       text not null check (length(name) between 1 and 200),
  status     text not null default 'active' check (status in ('active', 'suspended', 'closed')),
  created_at timestamptz not null default now()
);

-- Global identity record. Holds no profile data: only the identity-provider reference.
-- kind 'service' is an integration service account.
create table app.users (
  id           uuid primary key default gen_random_uuid(),
  auth_issuer  text not null check (length(auth_issuer) between 1 and 500),
  auth_subject text not null check (length(auth_subject) between 1 and 500),
  kind         text not null default 'person' check (kind in ('person', 'service')),
  status       text not null default 'active' check (status in ('active', 'disabled')),
  created_at   timestamptz not null default now(),
  unique (auth_issuer, auth_subject)
);

-- One membership per user per tenant, with one tenant role.
-- Platform operator and support operator are NOT tenant roles: they act outside a tenant
-- through separate, audited paths (API-09).
create table app.memberships (
  tenant_id  uuid not null references app.tenants (id) on delete restrict,
  id         uuid not null default gen_random_uuid(),
  user_id    uuid not null references app.users (id) on delete restrict,
  role       text not null check (role in ('org_owner', 'org_admin', 'instructor', 'learner', 'integration')),
  status     text not null default 'active' check (status in ('invited', 'active', 'suspended', 'removed')),
  created_at timestamptz not null default now(),
  primary key (tenant_id, id),
  unique (tenant_id, user_id)
);
create index memberships_user_idx on app.memberships (user_id);

create table app.groups (
  tenant_id  uuid not null references app.tenants (id) on delete restrict,
  id         uuid not null default gen_random_uuid(),
  kind       text not null check (kind in ('class', 'group')),
  name       text not null check (length(name) between 1 and 200),
  status     text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  primary key (tenant_id, id),
  unique (tenant_id, kind, name)
);

-- Composite foreign keys carry tenant_id, so a group and a membership of different
-- tenants can never be linked.
create table app.group_members (
  tenant_id     uuid not null,
  group_id      uuid not null,
  membership_id uuid not null,
  created_at    timestamptz not null default now(),
  primary key (tenant_id, group_id, membership_id),
  foreign key (tenant_id, group_id) references app.groups (tenant_id, id) on delete cascade,
  foreign key (tenant_id, membership_id) references app.memberships (tenant_id, id) on delete cascade
);
create index group_members_membership_idx on app.group_members (tenant_id, membership_id);

-- Row level security: enabled AND forced on every table, so a table owner is also bound.
alter table app.tenants       enable row level security;
alter table app.tenants       force  row level security;
alter table app.users         enable row level security;
alter table app.users         force  row level security;
alter table app.memberships   enable row level security;
alter table app.memberships   force  row level security;
alter table app.groups        enable row level security;
alter table app.groups        force  row level security;
alter table app.group_members enable row level security;
alter table app.group_members force  row level security;

-- Request role: sees and changes only rows of the current tenant.
create policy tenants_request_read on app.tenants
  for select to app_request using (id = app.current_tenant());

create policy memberships_request_all on app.memberships
  for all to app_request
  using (tenant_id = app.current_tenant())
  with check (tenant_id = app.current_tenant());

create policy groups_request_all on app.groups
  for all to app_request
  using (tenant_id = app.current_tenant())
  with check (tenant_id = app.current_tenant());

create policy group_members_request_all on app.group_members
  for all to app_request
  using (tenant_id = app.current_tenant())
  with check (tenant_id = app.current_tenant());

-- A user is visible to the request role only while they have a membership in the current
-- tenant. The subquery runs under the caller's own row security.
create policy users_request_read on app.users
  for select to app_request
  using (exists (select 1 from app.memberships m where m.user_id = users.id));

-- Identity role (used by the sign-in layer, API-03): creates and looks up global user rows.
-- It has no access to tenant tables.
create policy users_identity_all on app.users
  for all to app_identity using (true) with check (true);

-- Grants: least privilege. No delete or truncate anywhere for the request role on users/tenants.
grant usage on schema app to app_request, app_identity;
grant select on app.tenants to app_request;
grant select on app.users to app_request;
grant select, insert, update, delete on app.memberships, app.groups, app.group_members to app_request;
grant select, insert, update on app.users to app_identity;

insert into app.schema_migrations (version) values ('0001_tenant_membership');
