# Hosted control plane: database (API-02)

Status: **foundation only (API-02, API-04, API-06, API-07, API-08, API-09 and API-11 database parts), test data only.** Nothing here is deployed. The static app does not use it.
Decision record: `docs/adr/ADR-0001-backend-and-hosting.md`. Threat model: `docs/THREAT-MODEL-backend.md`.

## What is here

| File | Purpose |
|---|---|
| `migrations/0001_tenant_membership.up.sql` | Schema `app`: tenants, users, memberships, groups (classes), group members; row level security; two run-time roles |
| `migrations/0001_tenant_membership.down.sql` | Rollback (drops schema `app`; destroys data) |
| `migrations/0002_tenant_authorisation.up.sql` | (API-04) Server-derived request context `app.begin_request`, role rules inside a tenant, role `app_definer` |
| `migrations/0002_tenant_authorisation.down.sql` | Rollback to the 0001 state; keeps all data |
| `migrations/0003_events.up.sql` | (API-07, database part) Append-only `app.events` table and `app.ingest_events(batch)` |
| `migrations/0003_events.down.sql` | Rollback; destroys stored events (dump first) |
| `migrations/0004_audit.up.sql` | (API-09, database part) Audit log written by triggers, and `app.audit_event` for explicit events |
| `migrations/0004_audit.down.sql` | Rollback; destroys the audit log (export first) |
| `migrations/0005_retention.up.sql` | (API-11, database part) Per-tenant retention setting, `app.purge_expired_events`, `app.erase_member`, and the narrow `app_retention` role |
| `migrations/0005_retention.down.sql` | Rollback; drops the retention settings and sets erased memberships back to `removed` (erased data is not restored) |
| `migrations/0006_assignments.up.sql` | (API-06, database part) Course assignments to groups and learners |
| `migrations/0006_assignments.down.sql` | Rollback; destroys assignments (dump first) |
| `migrations/0007_reporting.up.sql` | (API-08, database part) Course outlines and the staff report functions |
| `migrations/0007_reporting.down.sql` | Rollback; destroys registered outlines (dump first); no learning data is lost |
| `migrations/0009_erasure_guard.up.sql` / `.down.sql` | (API-11 fix) Only the erasure role can mark a member erased; `app.erase_member` finishes rows that were only marked |
| `migrations/0008_limits.up.sql` / `.down.sql` | (API-10, first part) Rate limits, job records, usage snapshot; see "Limits, job records and alerts" |
| `migrations/0014_server_limits.up.sql` / `.down.sql` | (API-10) Two rate limits the HTTP server needs |
| `migrations/0016_invitations.up.sql` / `.down.sql` | (API-03) Single-use invitation codes, `app.create_invitation`, `app.redeem_invitation`, role `app_inviter`. Rollback destroys invitations; members made by them stay |
| `migrations/0017_membership_guards.up.sql` / `.down.sql` | (API-02 / API-04) The last active owner stays (also against erasure); only an owner makes or changes an admin. No data change |
| `../server/` | HTTP routes for sync and export (not deployed) |
| `../limits/` | Server helpers for API-10 |
| `migrations/0010_kept_progress.up.sql` / `.down.sql` | (API-08 / API-11) Completion survives the retention purge |
| `migrations/0011_erasure_gaps.up.sql` / `.down.sql` | (API-11) Closes ways an erasure could be left incomplete |
| `migrations/0012_tenant_export.up.sql` / `.down.sql` | (API-11) Tenant export |
| `../test/*.test.js` | 281 tests on an in-process Postgres (PGlite) |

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
3. The two `SECURITY DEFINER` functions added here (`begin_request`, `my_group_ids`) were the first in the schema (later migrations add more). Each is owned by `app_definer`, has an empty `search_path`, and is not executable by PUBLIC. A test pins this list, so adding another fails the audit until it is reviewed.
4. **Residual risk:** `app.tenant_id`, `app.membership_id` and `app.member_role` are ordinary transaction settings. Code that can run arbitrary SQL as `app_request` (for example through SQL injection) could set them itself. RLS protects against missing filters and mistaken queries in the API, not against a fully compromised API. Prevent injection with parameterised queries only, and never build SQL from request data.

## Events and sync ingest (API-07, database part)

The API calls `select app.ingest_events('{"events":[...]}')` in a request started with `app.begin_request`. The function runs as the caller (not SECURITY DEFINER), so tenant and role row security applies. It returns `{accepted, duplicates, rejected, results[]}` with one `{index, event_id, status, reason}` per event, in order.

- **Idempotent:** an event already stored for this learner returns `duplicate` and is not counted twice. A retry of a half-sent batch adds only the missing events. Delivery is at-least-once.
- **Server decides who:** tenant, learner and role come from the context. A payload naming `tenant_id`, `learner_id`, `membership_id`, `user_id` or `role` is rejected (`forbidden_field:<name>`). The browser client must not send them.
- **Allow-list:** only `event_id, device_id, device_sequence, event_type, course_id, package_hash, item_id, outcome, mode, occurred_at, schema_version`. Any other field (for example answer text) is rejected (`unknown_field`). No answer text or course source is stored.
- **Reasons the client can show under "needs attention":** `not_an_object`, `forbidden_field:*`, `unknown_field`, `invalid_event_id`, `unsupported_schema_version`, `invalid_device_id`, `invalid_device_sequence`, `invalid_course_id`, `invalid_event_type`, `invalid_package_hash`, `invalid_item_id`, `invalid_outcome`, `invalid_mode`, `occurred_at_out_of_range`, `invalid_event`, `conflict`. `conflict` means the event id, or the device sequence, is already used by another event; it never says whose.
- **Times:** `occurred_at` is the client clock, advisory only, accepted from 2020-01-01 to one day ahead. `received_at` is the server time.
- **Limits:** a batch over 500 events or 1 MiB raises `batch_too_large` and stores nothing. Rate limits and cost controls are API-10, not here.
- **Append-only:** the request role can insert and read events, never update, delete or truncate them. Reads follow the same role rules as memberships (own events; instructors their groups' members; admins the tenant).
- **Event types:** `session_started, lesson_completed, activity_completed, assessment_completed`; outcomes `correct, incorrect, partial, completed, skipped`; modes `practice, assessment, review`. A new type needs a new numbered migration and a schema version decision.
- **Storage on the free tier:** the 500 MB limit applies; measure the real row size with a load test before the pilot. The README makes no size estimate.

## Audit log (API-09, database part)

- `app.audit_log` records who did what in a tenant: tenant, time (server clock), actor membership and role (`system` when there was no request context, e.g. a migration or admin job), action such as `membership.updated`, entity type and id, and a small `detail`.
- **Written by triggers** on memberships, groups, group members and tenants (create, update, delete, including cascade deletes). An update that changes none of the audited fields writes nothing. A change that is rolled back leaves no row. Only role, status, kind, user and group ids are copied: no names and no email.
- `app.audit_event(action, entity_type, entity_id, detail)` lets the API record explicit events (for example `export.requested`). Tenant and actor come from the request context, the action must look like `noun.verb`, and the detail is capped at 4 KB. It must never hold personal data.
- **Who can read:** admins of the same tenant only. **Who can write:** nobody directly. The request role has no insert right; only the three reviewed `SECURITY DEFINER` functions write (`audit_row`, `audit_event`, plus `app_definer` as owner). A schema-audit test pins the full list of definer functions at four.
- **Append-only:** update, delete and truncate are refused by triggers, even for the table owner. A superuser can drop a trigger; that is a migration-role action and would show in the database logs, which this task does not set up.
- **Not here:** operator and support access (a platform path outside tenants), exports, package publishing, deletion and retention (API-05, API-11), shipping the log elsewhere, and a retention period (the free tier's 500 MB limit applies; measure before the pilot).

## Retention and erasure (API-11, database part)

- **Setting.** `app.tenant_retention` holds one optional row per tenant: `retention_days`, 30 to 3650. No row means keep until deleted on request. Only an admin of the tenant can read or change it; changes are audited.
- **Purge.** `app.purge_expired_events(now, max)` deletes events whose server `received_at` is older than the tenant's days, at most `max` rows per call (default 10000), and says `more: true` if the job should call again. It writes one `retention.purged` audit row per tenant with counts only. A time in the future is refused.
- **Erasure.** `app.erase_member(tenant, membership)` deletes that person's events and group links in that tenant and sets the membership to `erased`. If the person has no other live membership, their identity link is replaced by `erased:<id>` and the user is disabled, so the same sign-in no longer finds them (a new sign-in would create a new user). It is safe to repeat and refuses to erase the last active owner. One `member.erased` audit row keeps ids and counts only.
- **Who runs it.** Both functions run as the `app_retention` role (NOLOGIN; a scheduled job or an operator-run step uses it, never an HTTP request). No new SECURITY DEFINER function was added. The request role still cannot delete events.
- **Adding data later.** Any new table that names a membership or a user must be added to `erase_member`. A schema-audit test lists today's tables and fails when a new one appears.
- **Audit rows keep ids.** `audit_log` stays append-only and keeps membership ids. After erasure no name, subject or email is linked to those ids.

**Backups and restores (a hosting rule, not code).** Erased data stays in older backup files until they expire. Keep dump files for a fixed, short time (proposal: 35 days) and say so in the customer terms. After any restore, run erasure again for every person erased since that backup. The list of erased membership ids must therefore be kept **outside** the database (for example the `member.erased` audit rows exported with each backup), because a restore to an earlier point also brings back an earlier audit log. Do this in the restore drill.

The operator command in `backend/ops/` calls erasure and the purge; export has an HTTP route (`backend/server/`).

**Not built:** a scheduler, an HTTP path for erasure, tenant closure, stored reporting snapshots, the legal basis for each retention period. The retention periods are a customer and legal decision, not a technical one.

## Course assignments (API-06, database part)

`app.assignments` records that one course release is assigned to **one** target: a class or group, or one person. A release is `course_id`, `course_version`, `release_sequence` and `package_hash` (`sha256:` plus the hash of `manifest.json`), in the same formats as the signed statement of ADR-0004.

- **Who:** admins assign and cancel. A learner reads what is assigned to them or their groups. An instructor also reads what is assigned directly to members of their groups.
- **Study list:** `select * from app.my_assignments()` after `app.begin_request`. It returns active rows only and leaves out archived groups. If the same course comes from a group and directly, both rows are returned, highest sequence first per course; choosing one is the API's job.
- **No edits of what was assigned:** only `due_at` and `status` can change. To move to a new version, cancel and assign again. A cancelled row stays cancelled. Nothing can be deleted by the request role.
- **Targets:** the group must be active; the person must be active or invited and not an integration account. A group or membership that has any assignment cannot be deleted (archive the group or remove the member instead).
- **Audit:** every create and change writes an `assignment.*` row. Erasure deletes the person's direct assignments; audit rows keep the membership id and course release.
- **Release:** since 0019 a new assignment made through the request role must name a published, current release of a granted course. Later withdrawal or revoking does not change assignments already made.
- **Not checked:** signatures (the publisher command does that), and events are not rejected for lack of an assignment. `package_hash` is assumed to be the same value as `events.package_hash`; the sync client must follow that.

## Staff reports (API-08, database part)

Four functions, each run as the caller inside `app.begin_request`, so row security applies. Admins see the tenant; instructors see their own groups and those groups' members; learners and integrations are refused.

| Function | Returns |
|---|---|
| `app.report_completion(assignment?)` | One row per active assignment and learner: `not_started`, `in_progress` or `completed`, items done and total, last activity (server time), overdue, and whether the learner has activity on another release of the course |
| `app.report_module_progress(assignment)` | Items done and total per learner and module |
| `app.report_assessment(assignment)` | Per item: learners, attempts, correct, incorrect, partial (every attempt is counted) |
| `app.report_sync_health()` | Per active learner: last received, events and devices in 7 days, longest delay in 7 days |

A fifth function, `app.report_targets`, is the shared list of who is assigned what. It has no role check of its own: a learner calling it gets only what row security already shows them. A direct assignment to a staff member is listed like any other.

- **Course outline.** `app.release_outlines` holds the item list of one release: `[{"item_id","module_id","kind"}]`, at most 5000 items. An admin registers it; it cannot be edited, only deleted and registered again (audited). The `item_id` values must be the ones devices send in events. Nothing fills it automatically yet.
- **Without an outline** totals and overdue are empty and nobody is shown as `completed`.
- **Events without a package hash** are accepted by ingest but cannot be tied to a release, so no report counts them. The client must send the hash.
- **Done** means a matching `*_completed` event for the same course id and package hash, outcome not `skipped`. A wrong answer still counts as done.
- **Trust.** These are results reported by devices: practice evidence, not official grades or certificates.
- **Retention and reports.** Since 0010 the purge keeps which items each learner had done (see "Kept progress"), so completion and module progress survive it. Assessment attempt counts, sync health (a learner can show as never synced), "activity on another release" are still lost with the events. A course with nothing finished (only opened, or items skipped) goes back to `not_started`, and "last activity" then shows the last finished item, which can be earlier than before.
- **Not here:** rejected-event counts and retry counts (rejected events are not stored), exports, paging, an HTTP path. Speed on large data is not measured.

## Partner report access (migration 0015)

Requires 0001 to 0012. An `integration` membership may call `app.partner_report_completion`, `partner_report_module_progress`, `partner_report_assessment` and `partner_report_sync_health`, which return what an admin sees for that tenant. It has no other new access. These four are `SECURITY DEFINER` (owner `app_definer`), so the definer list is now eight. A later migration that makes a report read a new table must grant that table to `app_definer`, or the partner report fails. No data changes. Rollback: `0013.down`, before rolling back 0012 or older.

## Erasure guard (migration 0009)

Requires 0001 to 0006. Before 0009 a tenant admin could set a membership to `erased` with a plain update: nothing was deleted and `app.erase_member` answered `already_erased`. Now only `app_retention` (and roles that bypass row security) can create, set, change or delete an `erased` membership, no one can add an erased member to a group, and `app.erase_member` removes remaining events, group links, assignments and the sign-in identity even when the row already says `erased`.

Further gaps found at the same time are closed by 0011 (below).

Applying 0009 changes no data. (The query below includes the table added by 0010; leave that line out before 0010 is applied.) On a database that held data before it, list rows to re-run erasure on. Run as a superuser or a role with `BYPASSRLS`; the first line makes any other role get an error instead of an empty result:

```sql
set row_security = off;
select m.tenant_id, m.id from app.memberships m join app.users u on u.id = m.user_id
 where m.status = 'erased' and (
       exists (select 1 from app.events e where e.tenant_id = m.tenant_id and e.membership_id = m.id)
    or exists (select 1 from app.group_members g where g.tenant_id = m.tenant_id and g.membership_id = m.id)
    or exists (select 1 from app.assignments a where a.tenant_id = m.tenant_id and a.membership_id = m.id)
    or exists (select 1 from app.kept_progress p where p.tenant_id = m.tenant_id and p.membership_id = m.id)
    or (u.kind = 'person' and u.auth_subject not like 'erased:%'
        and not exists (select 1 from app.memberships o where o.user_id = m.user_id and o.status <> 'erased')));
reset row_security;
```

Then call `app.erase_member(tenant_id, id)` for each, as `app_retention`. A backup restored from before the erasure brings the data back and needs the same step.

## Limits, job records and alerts (API-10, migration 0008)

Requires 0001 to 0005; does not depend on 0006 or 0007. No server calls any of this yet.

| Piece | What it does |
|---|---|
| `app.take_rate_limit(name, key)` | Counts one request in a fixed window; returns allowed, remaining and retry-after seconds. Run as `app_limiter`, in its own transaction |
| `app.prune_rate_counters()` | Removes windows older than two days (run as `app_retention`) |
| `app.usage_snapshot()` | Database size, event totals, five busiest tenant ids, refusals, last good backup, restore drill and purge (run as `app_monitor`) |
| `app.job_runs` | Backup, restore drill and purge jobs record success or failure here (as `app_monitor`) |
| `limits/limits.js` | Keyed hash for network addresses, the member-then-tenant check, the 429 reply |
| `limits/alerts.js` | Alert rules and a plain-text report |

| Limit | Starting value (not measured) |
|---|---|
| `member_request` | 120 per minute |
| `member_sync` | 30 per minute |
| `tenant_request` | 3000 per minute |
| `address_signin` | 100 per 15 minutes per address |
| `user_request` | 240 per minute per signed-in user (0014) |
| `tenant_export` | 5 per hour per tenant (0014) |

- **Server rules.** Check the address limit before sign-in, then member before tenant. If the limiter fails or raises, refuse the request. Keep the address-hash secret in the server's secret store; changing it starts address counts again.
- **Jobs.** Each job records success and failure. The alerts show a failed latest run, a missing or old backup and restore drill; a purge that never ran raises nothing.
- **What the monitor can read.** Counter names, times and refusal counts (not keys), job records, and each event's tenant and arrival time.
- **Erasure.** `app.erase_member` also removes that member's counters. A membership marked erased by any other route keeps them until the two-day prune, which needs a scheduler.
- **Fixed windows** allow up to twice the limit across a window edge.
- **Roles.** Grant `app_limiter` and `app_monitor` to the connection roles that need them. `app_limiter` can change counters, so only trusted server code may use it.
- **Already in place:** ingest accepts at most 500 events and 1 MiB per batch.
- **Not here:** HTTP server and body-size cap, the platform's own sign-in and email limits, CDN and cache metrics, sync-backlog age (the server cannot see unsent events), a scheduler, delivery of alerts to anyone, a dashboard screen, client back-off. Counter writes add database load and size; not measured.
- **Rollback.** `0008.down` drops counters, limit values and job history; no learning data is touched. It can run on its own.

## Kept progress (migration 0010)

Requires 0001 to 0007 and 0009. Owner decision: completion is kept after the retention purge.

- `app.purge_expired_events` copies, from exactly the rows it deletes, which items were done into `app.kept_progress`: learner, course, release hash, item, kind and the time the server last saw it. No answers, scores, attempts, device ids or device times.
- `app.report_completion` and `app.report_module_progress` count kept items together with events.
- Readers are the same as for events. The request role cannot write. `app.erase_member` removes the rows, and so does deleting the membership (operators only since 0011).
- **Item ids now outlive the retention period.** Say so to a customer who sets one. The kept rows have no expiry of their own.
- Nothing is copied for a member already marked erased.
- Events purged before 0010 cannot be recovered.
- `app_retention` can now read the event columns `course_id`, `package_hash`, `event_type`, `item_id` and `outcome`.

## Erasure gaps (migration 0011)

Requires 0001 to 0007, 0009 and 0010.

- Only an operator or the erasure role can delete a membership or change its person or tenant. An admin sets `removed` instead.
- The identity role cannot change a user's kind, change a scrubbed user, or use the reserved `erased:` subject.
- Nothing can be stored for an erased member, including by a request already in progress: writers and erasure take the same transaction advisory lock. Two erasures of one person run one after the other. Both need the default READ COMMITTED isolation. Check them on a real Postgres with `test/concurrency-erasure.sh` (not run by `npm test`).
- **Still open:** an admin of another tenant who knows a user id can add a membership for that person, which keeps their identity from being scrubbed; an operator with a row-security bypass can do anything.

## Tenant export (migration 0012)

`app.export_tenant()` returns one JSON object per row. An org owner or admin calls it inside a request started by `app.begin_request`; anyone else is refused. Writing each row on its own line gives a JSON Lines file.

Format `olib-tenant-export`, version 1:

| Record `type` | Content |
|---|---|
| `header` (first) | `format`, `format_version`, `tenant_id`, `exported_at` |
| `tenant` | the tenant row |
| `user` | `id`, `auth_issuer`, `auth_subject`, `kind` of each person with a membership in this tenant |
| `membership`, `group`, `group_member`, `assignment`, `release_outline`, `event`, `kept_progress`, `retention_setting` | the table row; field names are the column names |
| `audit_entry` | the tenant's audit log, oldest first |
| `end` (last) | `records` (rows between header and end) and `counts` by type |

A file without the `end` record is incomplete. Timestamps are in UTC. A reader should ignore fields it does not know: new columns appear without a new version; a removed or renamed field needs version 2.

- Each export adds `export.requested` to the audit log, only if the transaction commits, so **the caller must commit**. That entry appears from the next export on.
- The file holds sign-in identifiers and learning records. Treat it as personal data.
- Data erased or purged before the export is not in it. A copy already downloaded is not changed by a later erasure.
- **Not built:** the HTTP path, download links that expire (threat DL-1), rate limiting, import. A suspended or closed tenant cannot start a request, so it cannot export: export before closing. Speed and memory on large tenants are not measured.
- A new table in schema `app` fails the test suite until it is added to the export or listed as not tenant data.

## Package registry (API-05, migration 0018)

`app.releases` holds signed release statements and their manifests; it is platform data, append-only, and a course's `sequence` only goes up. `app.course_entitlements` says which tenant may download which course. Writing is only for the role `app_publisher` (`ops/registry.js`); members read through row security. Grant and revoke write `course_entitlement.granted` and `course_entitlement.revoked` to the tenant's audit log.

- **Not checked by the database:** signatures.
- **Not in the tenant export:** `course_entitlements`.
- **Rollback:** `0018_package_registry.down.sql` destroys releases and entitlements; publish and grant again. Take a backup first.

## Deploying to a real Postgres (not done yet)

1. Apply the up files in order (all of them, by number) as the migration role with `psql -v ON_ERROR_STOP=1 -f ...`. 0002 needs the migration role to be allowed to create roles and to hand function ownership to `app_definer`; check this on the real host first.
2. Grant `app_request` and `app_identity` to the connection role the API uses.
3. **Before real data:** re-run these tests' checks against the real managed Postgres (schema audit, role attributes, no-context test). PGlite is not the production database; its results are evidence about the SQL, not about the host.

## Backup and rollback

- Before any migration on a database holding data: take a `pg_dump` and keep it outside the project (ADR-0001 section 4A; the free tier has no automatic backups).
- Rollback: apply the matching `.down.sql` in reverse order. `0012.down` removes the export function only. `0011.down` re-opens the erasure gaps. `0010.down` destroys kept progress (dump first). `0009.down` restores the 0006 behaviour, including the erasure defect. `0007.down` drops the outlines and report functions (roll it back before 0006). `0006.down` drops all assignments (dump first). `0005.down` drops the retention settings (export first; erased data cannot come back). `0004.down` drops the audit log (export first). `0003.down` drops the events table (dump first). `0002.down` keeps all data and restores the 0001 policies (roll back 0005, 0004 and 0003 first). `0001.down` drops schema `app` and everything in it; restore data from the dump if needed. Roles are not dropped.
- Compatibility rule: migrations are numbered, append-only once merged; a change to a merged migration is a new numbered migration, never an edit.

## Hosting note

There is no server yet. The app is deployed as static files on Vercel from GitHub. Nothing in `backend/` runs there. **Check before the pilot:** with no `.vercelignore`, a static Vercel deployment of the repository root probably also serves `backend/`, `docs/` and `test/` as public files. Nothing in them is secret by rule (no keys, no real names), but the schema and the threat model would be readable by anyone. Excluding them (a `.vercelignore` file) is a gate-file change for the owner to decide.

## Not in API-02 (do not assume it exists)

- Sign-in, sessions, account linking: API-03.
- Audit log, support access, deletion and retention: API-09, API-11.
- The HTTP sync endpoint, client outbox and retry (RT-xx), assignment checks (API-06), stored reporting snapshots.
- Rate limits, cost controls and alerts (API-10).
- Any claim that the system is secure. Threats are "closed" only when their test exists and passes; here that means TI-1 (database part), TI-2 (database rows), TI-3, TI-4, TI-5 and AU-5 at the database layer, on PGlite only. Not covered: package/asset paths, caches and logs (TI-6, TI-7), and a compromised API (see residual risk).

## Embed launch codes (0013, INT-01)

A partner's server, signed in as an `integration` member, asks for a code for one learner. The app exchanges the code once for the learner, tenant, parent origin and optional course. Code: `backend/auth/launch.js`.

- **Acceptance:** single use (also when two attempts race); 60 s default, 10 to 300 s; only the SHA-256 is stored; learners only, never staff; blocked if the membership, user or tenant is no longer active; no direct table access.
- **The server that will use this must:** take `allowedOrigins` from server-side tenant settings; pass the code in the URL fragment, never the query string, and never log it; rate-limit issue and redeem (API-10); create its session only after a successful redeem.
- **Limits:** the code is a bearer secret, so whoever holds it first can use it. Redemption does not check which site is framing the app: the stored `parent_origin` is for the server to use in `frame-ancestors` (INT-02). Issued and redeemed codes are not written to the audit log. No per-learner limit on outstanding codes. Expired rows are cleared only when the same tenant issues again. Tested on PGlite only, not a real Postgres.
- **Review (high tier):** two new `SECURITY DEFINER` functions and one erasure trigger.
- **Backup and rollback:** nothing to back up (codes live for minutes). `0013...down.sql` removes it all. Roll 0013 back before 0002.

## Invitations (API-03)

`app.invitations` is how a signed-in person gets into a tenant. No email address or name is stored.

- An admin makes a code (`app.create_invitation`, 1 hour to 14 days, 3 days by default, at most 500 open per tenant). Only the SHA-256 of the code is stored. Only an owner can invite an admin; nobody can invite an owner or an integration.
- `app.redeem_invitation(issuer, subject, code_hash)` is run as `app_identity` with values from a **verified** token. It is `SECURITY DEFINER`, owned by `app_inviter`, which can add a person, a membership and a class link and nothing else.
- A code works once. It stops working when it expires or is revoked, when its creator's role or status changes in any way (for good), when the creator is disabled, or when the tenant or class is no longer active. All of these give the same error.
- It never changes an existing membership: a suspended or removed person gets `already_member`. So does a person erased in this tenant who is still a member elsewhere: they cannot rejoin by code.
- Deleting a class by direct SQL while its code is being redeemed can deadlock; the database aborts one of the two, and repeating works.
- **Limit:** whoever holds the code can use it. The admin should give it to the person directly and can see which membership used it.
- Used and expired rows are kept (ids only). They are not in the tenant export; the audit log, which is, records each one made, revoked and used.

