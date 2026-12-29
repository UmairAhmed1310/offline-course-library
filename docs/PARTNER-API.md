# Partner API contract (INT-05, second slice) — draft

**Nothing here runs.** There is no HTTP server and nothing is deployed. The contract is `docs/api/openapi.json` (OpenAPI 3.1). It describes what the database layer in `backend/db` already does, so a server can be written against it.

## What it covers
My assignments, event batches, create and cancel an assignment, and the four staff reports. Each operation names its allowed roles (`x-roles`) and the database object behind it (`x-database`).

## Rules for the server
- The tenant in the path is a request, not proof. Call `app.begin_request` with the user id from the verified token; it refuses non-members.
- Apply the rate limits before the database call and answer 429 with `Retry-After`.
- A rejected event is still a 200 answer: read each result. Only a whole-batch limit is 413.
- A report about an assignment the caller cannot see returns an empty list, not 404.

## Versioning
The path carries the major version (`/v1`). Adding an optional field to a response or a new operation is compatible. Removing or renaming a field, adding a required request field or a new event type needs a new version or a schema version decision. Responses are closed objects in this draft, so a client that validates strictly must be updated when a field is added; decide before release.

## Partner system accounts
A partner account (role `integration`) may **read the four reports** of its own tenant (owner decision, 25 Dec 2026). For that role the server calls the `x-database-partner` function (migration 0013). It cannot send events, assign, cancel or register anything. The reports cover every learner in the tenant, by membership id. An admin grants access by creating the membership and ends it by suspending it.

**Still missing:** there is no way yet to issue or revoke a partner's sign-in credential.

## Not covered
Webhooks (first slice of INT-05), embed launch (INT-01), sign-in, export and erasure, users and groups, course outlines, package download, paging.

## Change control
`test/unit/openapi-contract.test.js` compares the contract with the SQL migrations (fields, allowed values, rejection reasons, limits). It reads the SQL as text; it does not call a database or a server. Partner report access is tested in `backend/test/partner-reports.test.js`; other roles here are not checked against row security.

Rollback: delete these files; no data or behaviour depends on them.
