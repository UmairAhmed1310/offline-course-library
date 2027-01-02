# INT-13.N01 — first-party offline handoff acceptance contract

**Status:** design/verification protocol only. No handoff implementation or browser acceptance is asserted.
**Blueprint:** v1.6, Phase 6, INT-13 (P0).
**Related contracts:** olib-embed/1 (INT-03), tenant launch context (INT-01), parent-origin policy (INT-02), first-party customer subdomain (INT-04), sync API (Phase 4).

## Outcome
Define a repeatable acceptance path from a customer iframe to a first-party PWA origin and back, without treating third-party iframe storage as reliable or allowing parent messages to authenticate, authorise, or carry learner data.

## Preconditions
- A named pilot tenant and exact parent origins are configured server-side.
- INT-01 launch exchange is implemented and security-reviewed; launch codes are one-time, short-lived, tenant/origin/purpose-bound, and never accepted from query strings.
- INT-02 response headers are deployed and verified for the tenant route.
- INT-03 message validation is wired with exact source/origin checks and explicit target origins.
- INT-04 first-party customer origin has valid TLS and is included in the supported browser/device matrix.
- Package assignment and sync endpoints exist for the test tenant. Use synthetic learner/course data only.

If any precondition is missing, record the case as **Blocked/Not run**, not passed.

## Required journey

### 1. Capability probe in iframe
- Probe the storage and PWA capabilities actually needed by the runtime; do not infer support from browser online status alone.
- If required storage is unavailable, show a persistent, accessible **Online-only preview** state and explain that offline study is unavailable in this embedded context.
- Do not create a false offline-ready badge or imply durability through an in-memory fallback.

### 2. Explicit first-party handoff
- Present a clear user-initiated action to continue on the tenant's first-party origin.
- Destination must be an exact configured HTTPS origin; reject wildcard, look-alike, unconfigured, downgrade, and unexpected-port origins.
- Do not auto-redirect on page load or receipt of an untrusted parent message.
- Do not put learner identifiers, course content, progress, access tokens, or reusable secrets in the destination URL.

### 3. Short-lived launch exchange
- Mint a single-use handoff code on the server, bound to tenant, learner/session, intended first-party origin, and narrow purpose.
- Exchange over HTTPS, consume atomically, and reject expired, replayed, wrong-tenant, wrong-origin, wrong-purpose, and malformed codes.
- Code must not become a bearer session after exchange; establish a first-party session using the approved INT-01 design.
- Redact codes from logs, analytics, referrers, and error messages; apply a restrictive referrer policy.

### 4. First-party offline execution
- Confirm the first-party origin has the expected storage capability and the assigned package is present and integrity-checked.
- Disconnect the network and complete a defined read/practice activity; record a synthetic progress event locally.
- Reload/restart while offline and confirm the package and pending event remain available.
- If persistence or package integrity is unavailable, surface a truthful recovery state and do not report a successful durable save.

### 5. Reconnect and sync
- Reconnect and submit the pending event through the authenticated sync contract.
- Confirm acknowledgement is idempotent: replaying the same event does not create a second accepted result.
- Distinguish locally recorded/provisional progress from server-accepted progress.
- Preserve and visibly identify rejected events; never silently discard them.

### 6. Safe return to parent
- Return only through explicit user action or documented completion action, to the exact previously validated parent origin.
- Send only the minimal INT-03 allow-listed status hint; do not send answer text, learner profile data, tokens, raw event payloads, or authoritative grade claims.
- Parent messages remain hints, not source of truth. Official result retrieval stays on the authenticated server API.
- If the parent is absent or its origin cannot be validated, remain usable on the first-party origin and show a safe completion state.

## Acceptance matrix

| ID | Scenario | Expected result | Evidence |
|---|---|---|---|
| H01 | Third-party storage blocked | Online-only preview shown; no offline-ready claim | Browser/version, storage probe, screenshot |
| H02 | Storage available in iframe | Probe result recorded; no assumption of durable storage | Browser/version, probe log |
| H03 | User selects handoff | Opens configured first-party origin; no automatic navigation | Screen recording and network trace |
| H04 | Unconfigured/look-alike/downgrade origin | Handoff refused; no code minted or disclosed | Negative test output |
| H05 | Valid code exchange | One first-party session established; code consumed | Redacted server trace and test result |
| H06 | Expired/replayed/wrong-tenant/wrong-origin code | Rejected without session | Negative test output |
| H07 | First-party offline activity | Activity usable offline; pending event retained across restart | Device/browser run record |
| H08 | Storage blocked or write fails | No durable-save success message; recovery guidance shown | Failure injection evidence |
| H09 | Reconnect and sync | One accepted event; duplicate replay remains one | API/database test evidence |
| H10 | Return to parent | Only allow-listed hint to exact origin; no sensitive payload | Message trace and negative assertions |
| H11 | Parent disappears or origin changes | No wildcard/fallback postMessage; first-party session remains usable | Browser test |
| H12 | Unsupported browser/device | Explicit not-supported/online-only outcome; no blanket compatibility claim | Matrix row |

## Security and privacy invariants
- Parent origin is configuration, never message or URL input.
- Authentication and authorisation are server-side; iframe messages cannot create identity or roles.
- No wildcard postMessage target origin.
- No reusable credential in URL, history, referrer, analytics, or logs.
- No learner content or answer text in parent messages.
- No silent success on blocked storage, failed writes, failed sync, or missing acknowledgements.
- Test data is synthetic; no real learner data is used.

## Test execution record template

| Field | Value |
|---|---|
| Run ID | |
| Tenant fixture | |
| App commit / deployment URL | |
| First-party origin | |
| Parent origin | |
| Browser + exact version | |
| Device + OS | |
| Network/storage conditions | |
| Scenarios run / not run | |
| Results and evidence links | |
| Defects and severity | |
| Operator / observer roles | |
| Date (UTC) | |
| Limitations | |

A scenario is **Pass** only when its expected result is observed and retained evidence identifies exact commit, environment, browser/device, and test. Otherwise use **Fail**, **Blocked**, or **Not run**. No phase exit can be inferred from this protocol alone.

## Rollback and compatibility
Documentation only; no runtime, stored data, API, package format, CSP, or deployment setting changes. Removing this document reverses the delivery. When implementation begins, version any changed launch/message contract and include compatibility, migration (if any), tests, backup, and rollback notes. Do not relax the global deny-by-default framing policy as a shortcut.

## Review gate
High tier. Owner and security reviewer must approve concrete implementation and test evidence before embedding or offline handoff is enabled for a pilot. Document review is not implementation approval.
