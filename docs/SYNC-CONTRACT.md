# Sync rejection and reconciliation contract (API-20)

**Status:** proposed, version `olib-sync-reasons/1`. It describes what the server on `main` does today. It changes no server behaviour, nothing is deployed, and the app does not sync yet. Tier: high (sync): owner and security reviewer before merge.

The codes, and the text safe to show to learners and staff, are in `docs/api/sync-reasons.json`. `backend/test/sync-contract.test.js` checks that table against the server. The route and fields are in `docs/api/openapi.json`.

## 1. One batch, one answer

`POST /v1/tenants/{tenantId}/events/batches` with `{"events": [...]}`, at most 500 events and 1 MiB.

A `200` holds `{accepted, duplicates, rejected, results[]}`. `results` has one `{index, event_id, status, reason}` for each event sent, in the same order. Match by `index`: `event_id` can be `null` for an event the server could not read.

## 2. Acknowledgements

| Status | Meaning | Client does | Will sending it again change anything? |
|---|---|---|---|
| `accepted` | stored now | mark synced | no |
| `duplicate` | this learner already has an event with this id | mark synced | no |
| `rejected` | not stored; `reason` says why | keep the event, show "needs attention" | no (terminal) |

- A rejection is **terminal** for the event as it is. Where the table says `retry_after_update: true`, a person may send it again after the app, the server or the device clock has been put right. Never retry it automatically.
- `duplicate` compares the event id only. A changed event sent with an old id is not stored, and the server keeps the first one.
- `accepted` means stored. It does **not** mean checked, graded or official: every result from a device is practice evidence. There is no provisional or confirmed grade status in the server.
- An unknown `reason` is treated as terminal. An unknown `status`, or no result for an event, leaves the event pending.

## 3. When the whole request fails

Nothing is reported as stored, so **keep every event pending**. After a lost answer the server may already have stored them; sending again is safe.

| Action | For | Client does |
|---|---|---|
| `retry` | `500`, `503`, no answer, network error | wait, doubling the delay, and send again; wait at least `Retry-After` |
| `wait` | `429` | wait at least `Retry-After` |
| `sign_in` | `401` | get a new sign-in, then send again |
| `split` | `413` | send fewer events; one event alone always fits |
| `stop` | `400`, `403`, `404`, `405`, `415` | do not repeat the same request automatically; tell the person |

An unlisted `5xx` is `retry`; an unlisted `4xx` is `stop`. Study is never blocked by any of these.

## 4. What is not checked at sync

The server accepts an otherwise valid event when:

- its `package_hash` names an old, withdrawn or unknown release;
- the organisation has no grant for the course;
- there is no assignment, or it is cancelled or past its due date.

Learning that happened offline is kept. The blueprint (API-20) lists reason codes for these cases; **they are not defined or sent**. Refusing or flagging such events is an owner decision. Recommended: keep accepting, and show the condition in staff reports later. Any new code is a new version of this table.

## 5. Audit fields

| What | Stored by the server |
|---|---|
| `accepted` event | the event, with tenant, learner (from the sign-in, never from the payload) and `received_at` |
| `duplicate` | nothing new |
| `rejected` event | **nothing**: the only record is the answer and what the client keeps |
| failed request | a log line with route and error code for unexpected errors only; no values |

So staff cannot yet see rejected events in any report. That needs a migration and is not part of this change.

## 6. What the client on `main` still lacks (for RT-04)

The outbox in `index.html` is not wired to a network. Compared with this contract:

- it has one response to every failed request (`obFail`: back off and try again), so a `400` or `403` would be repeated for ever;
- it does not read `Retry-After`, and does not halve a batch on `413`;
- it shows the reason code, not the text in the table;
- it names `invalid_occurred_at` for a time it cannot parse, where the server answers `invalid_event`, and it requires milliseconds and `Z`, which is stricter than the server.

## 7. Changing the codes

A code is never renamed or given a new meaning. Adding one: add it to the table, the server, `docs/api/openapi.json` and the test in one change. Clients already treat an unknown reason as terminal and keep the event.

**Rollback:** delete this document, the table and the test, and revert the added response entries in `openapi.json`. No stored data changes.
