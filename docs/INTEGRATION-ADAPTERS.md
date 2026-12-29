# Integration adapters: `olib-connection/1`

**Task:** CFG-06 · **Status:** proposed, not reviewed, **no real connector exists** and nothing calls this. High tier: it handles secret references and outgoing data.

`config/integrations/adapter.mjs` is the common frame for connectors **written and reviewed as part of this product**. It does not load outside code (`docs/EXTENSION-CONTRACT.md`) and makes no network request itself.

## A connector
`{ manifest, fields, operations: { name: { idempotent } }, run(operation, data, context), health() }`
The manifest is an `olib-extension/1` adapter. `fields` is everything it may ever be given.

## A tenant's connection
```json
{ "schema": "olib-connection/1", "tenantId": "example-centre", "adapterId": "org.example.roster",
  "adapterVersion": "1.0.0", "enabled": true, "destination": "api.example.org",
  "mapping": { "courseId": "course_code" }, "secretRefs": { "token": "EXAMPLE_TOKEN_REF" } }
```
`secretRefs` holds **names** of secrets. The host fetches the value at call time, for that tenant only. Never put a secret in this file. A name check cannot catch every pasted secret.

## What `invoke` checks before anything is called
Connector and settings valid · same tenant · enabled · release approved, compatible and unchanged · **every** permission granted · known operation · secrets present. Only mapped, simple fields are sent.

## Retries and health
Only idempotent operations are retried (3 tries, at most 5, doubling delays). A non-idempotent one that times out or is busy ends as `outcome_unknown`: a person must check the other system. Health is `unknown`, `healthy`, `degraded` or `down`, from recent results; the caller keeps those results and calls the connector's `health()`.

## Limits
- The connector's own code is trusted. It gets the secrets and could send data anywhere; **the destination is not enforced on the network**. Code review is the control.
- A timeout tells the connector to stop; it cannot force it.
- No queue, storage, scheduling, rate limit, audit store or per-tenant secret vault.

**Rollback:** revert the commit. No stored data.
