# HTTP layer: sync and export (API-07, API-11)

`app.js` puts two routes in front of the database functions. **Nothing is deployed, and nothing here can reach a real database yet:** there is no Postgres driver, key-set download or start script. The tests run it over a local socket with PGlite behind it.

| Route | Who | Answer |
|---|---|---|
| `POST /v1/tenants/{tenantId}/events/batches` | a member (not `integration`) | 200 with one result per event; see `app.ingest_events` |
| `GET /v1/tenants/{tenantId}/export` | `org_owner`, `org_admin` | the export as JSON Lines; format in `backend/db/README.md` |

Errors are `{"error": "<code>"}`: 400, 401, 403, 404, 405, 413, 415, 429 (with `Retry-After`), 500, 503.

## Order of checks

1. Verify the token and look up the user. Users are never created here. Only **failures** count against the network address (`address_signin`), so a class behind one address is not slowed by normal use.
2. `user_request` limit (240 a minute, migration 0014), so refused requests are counted too. Then `app.begin_request` with the user id from the token. A tenant the user does not belong to is refused before any of its allowance is used.
3. Member limit (`member_sync` or `member_request`), then `tenant_request`. A limiter error refuses the request (503).
4. Export only: role check, one export per tenant and two per process at a time (503), then `tenant_export` (5 per hour per tenant, not measured).
5. The export is read through a cursor into a private temporary file and **committed** before the first byte is sent, so data does not leave without its audit entry. A download that breaks off is still audited. Over 200 MiB is refused (413, nothing audited); a download slower than 5 minutes is cut off.

An event holding a NUL or an unpaired surrogate is rejected on its own as `invalid_event`; the rest of the batch is stored. Serialisation, deadlock and timeout errors answer 503 with `Retry-After`.

## What a database adapter must do

- `transaction(fn)` resolves only after the server confirms `COMMIT`, and rejects if the answer is `ROLLBACK`. The audit guarantee depends on this.
- One connection per transaction. Set `statement_timeout`, `lock_timeout`, `idle_in_transaction_session_timeout` and a time limit for getting a connection from the pool. Nothing in `app.js` bounds a held transaction.

## Wiring

`createApiServer({ db: { identity, request, limiter }, verify, allowedIssuers, allowedOrigins, addressSecret, clientAddress, log })` returns an `http.Server` that the caller starts. Each `db` object has `transaction(fn)` giving `exec` and `query`. Use separate connections for identity and request (ADR-0003). `addressSecret` (32 characters or more) comes from the secret store.

## Before this is deployed

- A database driver adapter (see above), key-set download and cache, and configuration from `docs/DEPLOYMENT-CONFIG.md`.
- TLS in front. Behind a proxy, set `clientAddress`, or every caller shares the proxy's address.
- The export is written to the server's temporary folder, which must have room for it and must not be shared. A crash can leave a file behind, so clear that folder on start. Large tenants are not measured, and the limits above are per process, not across several servers.
- Each request from an address that keeps failing sign-in still costs a signature check and a database write. Put a per-address limit in the proxy in front.
- There is no expiring download link (threat DL-1): the file comes directly from an authenticated request.
- A valid token works until it expires, at most one hour.
- No other route yet: assignments, reports, sign-in and erasure have none.
- The draft contract in `docs/api/openapi.json` (INT-05) does not list the export route.

Rollback: stop the server, then `0014.down`. Without the server, nothing calls this code.
