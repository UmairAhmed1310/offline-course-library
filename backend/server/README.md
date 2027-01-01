# HTTP layer: sync, export, invitations, members, classes, assignments, reports and audit log (API-02 to API-04, API-06 to API-09, API-11)

`app.js` puts these routes in front of the database functions; `start.js` runs it. **Nothing is deployed, and it has not been run against a real sign-in provider or hosted database.** The tests run it over a local socket with PGlite or a throwaway PostgreSQL behind it.

| Route | Who | Answer |
|---|---|---|
| `POST /v1/tenants/{tenantId}/events/batches` | a member (not `integration`) | 200 with one result per event; see `app.ingest_events` |
| `GET /v1/tenants/{tenantId}/export` | `org_owner`, `org_admin` | the export as JSON Lines; format in `backend/db/README.md` |
| `POST /v1/tenants/{tenantId}/invitations` | `org_owner`, `org_admin` | body `{"role", "group_id"?, "expires_in_hours"?}`; 201 with `code`, shown only this once |
| `GET /v1/tenants/{tenantId}/invitations` | `org_owner`, `org_admin` | 1000 at most, open ones first, then newest; without codes |
| `POST /v1/tenants/{tenantId}/invitations/{id}/revoke` | `org_owner`, `org_admin` | 200; 404 if used or not there |
| `POST /v1/invitations/redeem` | anyone with a verified token | body `{"code"}`; 200 with `tenant_id` and `role`; 404 `invalid_code`; 409 `already_member` |
| `GET /v1/tenants/{tenantId}/members` | `org_owner`, `org_admin`, `instructor` | `id`, `role`, `status`, `group_ids`, `created_at`; 500 at a time, then `?after={next}`. An instructor sees their own classes' members |
| `POST /v1/tenants/{tenantId}/members/{id}` | `org_owner`, `org_admin` | body `{"role"?, "status"?}`; status `active`, `suspended` or `removed`; 409 `last_owner` |
| `GET /v1/tenants/{tenantId}/groups` | `org_owner`, `org_admin`, `instructor` | classes and groups (2000 at most); an instructor sees their own |
| `POST /v1/tenants/{tenantId}/groups` | `org_owner`, `org_admin` | body `{"kind": "class" or "group", "name"}`; 201; 409 `name_taken` |
| `POST /v1/tenants/{tenantId}/groups/{id}` | `org_owner`, `org_admin` | body `{"name"?, "status"?}`; status `active` or `archived`. There is no delete |
| `POST /v1/tenants/{tenantId}/groups/{id}/members` | `org_owner`, `org_admin` | body `{"membership_id"}`; active member and active class only; repeating is harmless |
| `POST /v1/tenants/{tenantId}/groups/{id}/members/{membershipId}/remove` | `org_owner`, `org_admin` | 200; 404 if not in it |
| `GET /v1/tenants/{tenantId}/assignments` | `org_owner`, `org_admin`, `instructor` | 500 at a time, then `?after={next}`. An instructor sees their classes' and those members' |
| `POST /v1/tenants/{tenantId}/assignments` | `org_owner`, `org_admin` | body `{"course_id", "course_version", "release_sequence", "package_hash", "group_id" or "membership_id", "due_at"?}`; 201; 409 `already_assigned` |
| `POST /v1/tenants/{tenantId}/assignments/{id}` | `org_owner`, `org_admin` | body `{"due_at"?, "status": "cancelled"?}`; `due_at` null clears it; 409 `cancelled` |
| `GET /v1/tenants/{tenantId}/me/assignments` | any member | the caller's own active assignments, direct and through active classes (1000 at most) |
| `GET /v1/tenants/{tenantId}/audit` | `org_owner`, `org_admin` | the organisation's audit log, newest first, 500 at a time, then `?before={next}`; see below |

Errors are `{"error": "<code>"}`: 400, 401, 403, 404, 405, 409, 413, 415, 429 (with `Retry-After`), 500, 503.

Only an owner makes an admin or changes one, and nobody becomes or stops being an integration account
over these routes. Migration 0017 enforces this and the last-owner rule in the database. The database
holds no names or emails: an admin matches a member ID to a person through the invitation that made it
(`redeemed_membership_id`). An owner whose user account is disabled still counts as an active
owner. A removed or suspended member keeps their class links, which come back with them.

Known limits: an instructor still sees an archived class's assignments; a class archived or a member
removed at the same moment as an assignment can still receive it (it shows again if restored); changing a
person's assignment while that person is being erased can end one of the two with 503 or a failed
erasure, to be run again.

An assignment records what was assigned. Nothing checks that the release exists or is signed (there is
no package registry yet, API-05), and no course is downloaded through these routes.

## Audit log

Each entry has `id`, `occurred_at`, `actor_membership_id` (null for jobs run outside a request),
`actor_role`, `action`, `entity_type`, `entity_id` and `detail`. The internal user id stored in some
details is left out of the answer. An unknown `before`, or one whose entry was purged, gives an empty
page. Reading the log is not itself logged. No filters or search. There is no support-operator access,
and package publishing is not logged (there is no package registry yet, API-05).

## Package registry (API-05)

For any active member; row security returns only courses the tenant has been granted (`ops/REGISTRY.md`).

- `GET /v1/tenants/{tenantId}/releases` — the newest signed statement of each granted course: `course_id`, `course_version`, `sequence`, `status`, `min_runtime`, `package_hash`, `issued_at`. At most 500.
- `GET /v1/tenants/{tenantId}/releases/{courseId}/{sequence}` — `envelope` and `manifest` (base64). `404` if not published or not granted, `410 withdrawn` if a later withdrawal covers it.

The client must verify the signature and hashes itself. Asset files are not served.

An assignment (`POST /assignments`) must name a published, current release of a granted course, otherwise `409 release_not_available` (migration 0019).

## Order of checks

1. Verify the token and look up the user. A user row is made only by redeeming a valid invitation (limits: `identity_invite`, 10 attempts per 15 minutes per signed-in identity; `address_invite`, 100 refused codes per 15 minutes per address). Only **failures** count against the network address (`address_signin`), so a class behind one address is not slowed by normal use.
2. `user_request` limit (240 a minute, migration 0014), so refused requests are counted too. Then `app.begin_request` with the user id from the token. A tenant the user does not belong to is refused before any of its allowance is used.
3. Member limit (`member_sync` or `member_request`), then `tenant_request`. A limiter error refuses the request (503).
4. Export only: role check, one export per tenant and two per process at a time (503), then `tenant_export` (5 per hour per tenant, not measured).
5. The export is read through a cursor into a private temporary file and **committed** before the first byte is sent, so data does not leave without its audit entry. A download that breaks off is still audited. Over 200 MiB is refused (413, nothing audited); a download slower than 5 minutes is cut off.

An event holding a NUL or an unpaired surrogate is rejected on its own as `invalid_event`; the rest of the batch is stored. Serialisation, deadlock and timeout errors answer 503 with `Retry-After`.

## The database adapter (`pg.js`)

`openDatabase({ identity, request, limiter })` returns the `db` that `createApiServer` needs. It uses the `pg` package (MIT, pinned in `backend/package.json`).

- **Logins.** Run `login-role.sql` once after the migrations: it makes `olib_identity`, `olib_request` and `olib_limiter`, each a member of one role. Set each password with `\password` and keep it in the secret store. The adapter refuses to start if a login has any power of its own or a role other than its one (superuser and similar attributes, a second server role, an admin option, its own objects or grants), so no login can act as two roles.
- **Connections.** Give each one `host`, `port`, `database`, `user`, `password`, `ssl`; nothing else is accepted. A remote host needs TLS with certificate checks, which stay on even if `NODE_TLS_REJECT_UNAUTHORIZED=0` is set.
- **Transactions** resolve only after the server confirms `COMMIT`. If the answer never arrives the request gets 503; the commit may still have happened. Repeating a sync is safe (duplicate events are skipped).
- **Limits** (not measured): 10 connections each for sign-in, requests and limits (30 in all, check the provider allows it), 5 s to get one, 15 s per statement, 5 s per lock wait, 60 s idle inside a transaction, 20 s without an answer from the network.
- **Not tried:** a hosted provider, a connection pooler such as PgBouncer, failover, or load.

Tests on a real PostgreSQL 16: `npm run test:postgres` (throwaway cluster, synthetic data). Plain `npm test` does not run them.

**Rollback:** remove `pg.js`, `login-role.sql` and the `pg` dependency; no stored data changes. The login is removed with `drop role olib_identity, olib_request, olib_limiter`.

## Starting it (`start.js`)

`cd backend && npm ci && npm start`, with the settings of `docs/DEPLOYMENT-CONFIG.md` in the environment. It needs the repository's `tools/` and `config/` beside `backend/`.

- Required: `OLIB_ENV`, `OLIB_CONFIG_VERSION`, `OLIB_AUTH_ISSUER_URL` (exactly the token's `iss`), `OLIB_AUTH_JWKS_URL`, `OLIB_AUTH_AUDIENCE`, `OLIB_SECRET_DB_IDENTITY_URL`, `OLIB_SECRET_DB_REQUEST_URL`, `OLIB_SECRET_DB_LIMITER_URL`, `OLIB_SECRET_ADDRESS_KEY`; `OLIB_API_ALLOWED_ORIGINS` for browser calls.
- It refuses to start if a setting is missing or wrong, the key set cannot be downloaded, or a database login is unsafe. It also refuses to hold `OLIB_SECRET_DATABASE_URL`. Messages name settings and codes, never values.
- It listens on `127.0.0.1:8787` in **plain HTTP**. Change `OLIB_API_HOST` only behind something that does TLS.
- A database URL with `sslmode=require` or stricter is checked in full (certificate and host name). A provider with its own certificate authority needs `OLIB_API_DB_CA_FILE`.
- On SIGINT or SIGTERM, running requests get 10 s. On start, export folders older than an hour are removed.
- **Behind a proxy all callers share one address**, so one caller's failed sign-ins can block everyone's (not their successful ones). Reading the proxy's address header is not built: it depends on the host.

## Wiring

`createApiServer({ db: { identity, request, limiter }, verify, allowedIssuers, allowedOrigins, addressSecret, clientAddress, log })` returns an `http.Server` that the caller starts. Each `db` object has `transaction(fn)` giving `exec` and `query`. Use separate connections for identity and request (ADR-0003). `addressSecret` (32 characters or more) comes from the secret store.

## Reports

Read only, for owners, admins and instructors (instructors see their own classes). Learners and integrations get 403.

| Route | Returns |
|---|---|
| `GET /v1/tenants/{t}/reports/completion[?assignment={id}]` | one row per assignment and learner: status, items done and total, last activity, overdue |
| `GET /v1/tenants/{t}/reports/assignments/{id}/modules` | items done and total per learner and module, and `outline` (false: no course outline, so no rows) |
| `GET /v1/tenants/{t}/reports/assignments/{id}/assessment` | per item: learners, attempts, correct, incorrect, partial |
| `GET /v1/tenants/{t}/reports/sync-health` | per active learner: last received, events, devices and longest delay in 7 days |

Each answer is `{rows, next}`, 500 rows at a time; ask again with `?offset={next}`. A report is computed again for every page, so rows can move between pages while learners sync. On the two `/reports/assignments/{id}/` routes an assignment the caller may not see is 404; `completion?assignment=` answers with no rows. A cancelled assignment has no rows. After the retention purge, assessment counts shrink and sync health can show a learner as never synced; completion and module progress are kept. An instructor also sees direct assignments to staff who are in their classes, and learners of their archived classes (existing database rules). The figures come from learners' devices: practice evidence, not official grades. Reading a report is not written to the audit log. Speed on large organisations is not measured.

## Before this is deployed

- a real sign-in provider and hosted database, and a decision on the host.
- TLS in front. Behind a proxy, set `clientAddress`, or every caller shares the proxy's address.
- The export is written to the server's temporary folder, which must have room for it and must not be shared. A crash can leave a file behind, so clear that folder on start. Large tenants are not measured, and the limits above are per process, not across several servers.
- Each request from an address that keeps failing sign-in still costs a signature check and a database write. Put a per-address limit in the proxy in front.
- There is no expiring download link (threat DL-1): the file comes directly from an authenticated request.
- A valid token works until it expires, at most one hour.
- No route yet for sign-in, erasure or registering a course outline (so reports show totals as unknown until an outline is put in the database).
- The draft contract in `docs/api/openapi.json` (INT-05) does not list the export route.

Rollback: stop the server, then `0014.down`. Without the server, nothing calls this code.
