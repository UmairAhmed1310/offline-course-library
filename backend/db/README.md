# Hosted control plane: database (API-02)

Status: **foundation only (API-02 and API-04), test data only.** Nothing here is deployed. The static app does not use it.
Decision record: `docs/adr/ADR-0001-backend-and-hosting.md`. Threat model: `docs/THREAT-MODEL-backend.md`.

## What is here

| File | Purpose |
|---|---|
| `migrations/0001_tenant_membership.up.sql` | Schema `app`: tenants, users, memberships, groups (classes), group members; row level security; two run-time roles |
| `migrations/0001_tenant_membership.down.sql` | Rollback (drops schema `app`; destroys data) |
| `migrations/0002_tenant_authorisation.up.sql` | (API-04) Server-derived request context `app.begin_request`, role rules inside a tenant, role `app_definer` |
| `migrations/0002_tenant_authorisation.down.sql` | Rollback to the 0001 state; keeps all data |
| `../test/*.test.js` | 35 tests on an in-process Postgres (PGlite) |

Run the tests: `cd backend && npm install && npm test`. This folder has its own `package.json`; the root `package.json`, CI and every gate file are unchanged. The one dev dependency is `@electric-sql/pglite` (pinned 0.6.3), used only by these tests. **A CI job for it is not added here** (that is a gate-file change for the owner to decide).

## Model

- `tenants`: an organisation. Never deleted while data exists; use `status`.
- `users`: global identity reference only (issuer + subject, kind person or service). No names, emails or other profile data.
- `memberships`: one row per user per tenant, one tenant role: `org_owner`, `org_admin`, `instructor`, `learner`, `integration`. Platform operator and support operator are not tenant roles.
- `groups`: `class` or `group`, unique name per tenant and kind. `group_members` links a group to a membership.
- Every tenant-owned table has `tenant_id`, and links use composite keys that include it, so cross-tenant links cannot be created.

## How isolation works (defence in depth)

1. The API derives the tenant from the verified token and server-side membership, then runs each request in a transaction as role `app_request` with `select set_config('app.tenant_id', '<uuid>', true)` (transaction local).
2. RLS is enabled **and forced** on every table. Policies compare `tenant_id` to `app.current_tenant()`. No context, or an empty one, matches nothing; a malformed one raises an error.
3. `app_request` is not a superuser, not BYPASSRLS, owns no table, and has no insert/update/delete on tenants or users and no truncate.
4. `app_identity` (for the sign-in layer, API-03) can create and look up users and cannot read any tenant table.
5. The migration role (table owner) is for migrations and named admin jobs only, never request handlers.

## Request context and role rules (API-04)

1. The API verifies the token (API-03), then in one transaction as `app_request` calls `select app.begin_request(<user id from the token>, <tenant id>)`. It looks up the user's **active** membership in an **active** tenant and sets the tenant, membership and role for that transaction. No membership, a removed or suspended one, a disabled user or a suspended tenant raises `no active membership`. Nothing the client sends decides tenant or role.
2. Rules (always AND the tenant check): admins (`org_owner`, `org_admin`) read and write everything in their tenant; learners and integrations read only their own membership and the groups they belong to; instructors also read the members of their own groups. Only admins write. Only an `org_owner` may create, change or remove an `org_owner` membership.
3. The two `SECURITY DEFINER` functions (`begin_request`, `my_group_ids`) are the only ones in the schema. Each is owned by `app_definer`, has an empty `search_path`, and is not executable by PUBLIC. A test pins this list, so adding another fails the audit until it is reviewed.
4. **Residual risk:** `app.tenant_id`, `app.membership_id` and `app.member_role` are ordinary transaction settings. Code that can run arbitrary SQL as `app_request` (for example through SQL injection) could set them itself. RLS protects against missing filters and mistaken queries in the API, not against a fully compromised API. Prevent injection with parameterised queries only, and never build SQL from request data.

## Deploying to a real Postgres (not done yet)

1. Apply the up files in order (0001, then 0002) as the migration role with `psql -v ON_ERROR_STOP=1 -f ...`. 0002 needs the migration role to be allowed to create roles and to hand function ownership to `app_definer`; check this on the real host first.
2. Grant `app_request` and `app_identity` to the connection role the API uses.
3. **Before real data:** re-run these tests' checks against the real managed Postgres (schema audit, role attributes, no-context test). PGlite is not the production database; its results are evidence about the SQL, not about the host.

## Backup and rollback

- Before any migration on a database holding data: take a `pg_dump` and keep it outside the project (ADR-0001 section 4A; the free tier has no automatic backups).
- Rollback: apply the matching `.down.sql` in reverse order. `0002.down` keeps all data and restores the 0001 policies. `0001.down` drops schema `app` and everything in it; restore data from the dump if needed. Roles are not dropped.
- Compatibility rule: migrations are numbered, append-only once merged; a change to a merged migration is a new numbered migration, never an edit.

## Not in API-02 (do not assume it exists)

- Sign-in, sessions, account linking: API-03.
- Audit log, support access, deletion and retention: API-09, API-11.
- Event tables and the sync endpoint: API-07.
- Any claim that the system is secure. Threats are "closed" only when their test exists and passes; here that means TI-1 (database part), TI-2 (database rows), TI-3, TI-4, TI-5 and AU-5 at the database layer, on PGlite only. Not covered: package/asset paths, caches and logs (TI-6, TI-7), and a compromised API (see residual risk).
