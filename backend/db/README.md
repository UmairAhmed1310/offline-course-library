# Hosted control plane: database (API-02)

Status: **foundation only, test data only.** Nothing here is deployed. The static app does not use it.
Decision record: `docs/adr/ADR-0001-backend-and-hosting.md`. Threat model: `docs/THREAT-MODEL-backend.md`.

## What is here

| File | Purpose |
|---|---|
| `migrations/0001_tenant_membership.up.sql` | Schema `app`: tenants, users, memberships, groups (classes), group members; row level security; two run-time roles |
| `migrations/0001_tenant_membership.down.sql` | Rollback (drops schema `app`; destroys data) |
| `../test/*.test.js` | 17 tests on an in-process Postgres (PGlite) |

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

## Deploying to a real Postgres (not done yet)

1. Apply the up file as the migration role with `psql -v ON_ERROR_STOP=1 -f ...`.
2. Grant `app_request` and `app_identity` to the connection role the API uses.
3. **Before real data:** re-run these tests' checks against the real managed Postgres (schema audit, role attributes, no-context test). PGlite is not the production database; its results are evidence about the SQL, not about the host.

## Backup and rollback

- Before any migration on a database holding data: take a `pg_dump` and keep it outside the project (ADR-0001 section 4A; the free tier has no automatic backups).
- Rollback: apply the matching `.down.sql`. It drops schema `app` and everything in it. Restore data from the dump if needed. Roles are not dropped.
- Compatibility rule: migrations are numbered, append-only once merged; a change to a merged migration is a new numbered migration, never an edit.

## Not in API-02 (do not assume it exists)

- Role-based rules inside a tenant (a learner reading other learners' memberships, only admins creating memberships): API-04 (threat IDs TI-2, AU-5).
- Sign-in, sessions, account linking: API-03.
- Audit log, support access, deletion and retention: API-09, API-11.
- Event tables and the sync endpoint: API-07.
- Any claim that the system is secure. Threats are "closed" only when their test exists and passes; here that means TI-3, TI-4 and TI-5 at the database layer and the database part of TI-1, on PGlite only.
