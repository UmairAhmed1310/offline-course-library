# Partner webhooks (INT-05, first slice)

Code: `backend/webhooks/webhooks.js`. **Nothing sends a webhook yet**: there is no server, endpoint store, queue or API document (OpenAPI).

## Message
Body: JSON `{id, type, version: 1, tenant_id, created_at, data}`. Types and data fields are listed in `EVENTS`; only ids and numbers are allowed.

| Header | Value |
|---|---|
| `olib-webhook-id` | Same for every retry of one message |
| `olib-webhook-timestamp` | Unix seconds of this attempt |
| `olib-webhook-signature` | `v1,` + hex HMAC-SHA256 of `id.timestamp.body` with the partner's secret |

## Receiver rules
Verify the raw body before parsing. Refuse if the time differs by more than 300 s. Compare in constant time. Remember ids for 2 days and ignore repeats. Accept the previous secret while rotating. A partner that claims an id and then fails to process it must release it, or the retry is dropped.

## Sender rules
- Retry network errors, 408, 429 and 5xx after 1 min, 5 min, 30 min, 2 h, 6 h and 24 h, then give up. 410 disables the endpoint. Other answers are not retried.
- At registration use `isAllowedEndpoint`. At send time resolve the name, check **every** address with `isPublicAddress`, connect to that checked address, and do not follow redirects.
- One random secret per partner endpoint, at least 32 bytes, kept in the server's secret store. Never in the repository, a URL or a log.

## Not built
Sending, delivery records, secret storage and rotation steps, rate limits, OpenAPI and REST endpoints.
