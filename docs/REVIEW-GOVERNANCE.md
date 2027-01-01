# PKG-19.N01 — Reviewer roster and decision governance

**Status:** proposed contract, version 1.0. **Contract:** `olib-review-roster/1`.

## Boundary
The roster identifies appointed review roles and scope. It uses opaque `person_ref` values; identity mappings and appointment/credential evidence belong in an institution-controlled restricted store, not the public repository or a course package. A roster entry does not prove identity, qualification or institutional authority. The institution must verify those facts.

## Roles and authority
| Role | May do | Must not do |
|---|---|---|
| Content author | Prepare content and respond to findings | Approve or publish their own content |
| Subject reviewer | Review assigned subject areas; record checklist evidence; approve or reject | Review outside appointed expertise or approve their own content |
| Independent reviewer | Second review for high-risk/contested content, conflicts or appeals | Replace the subject-expert decision without explicit appointment |
| Review coordinator | Maintain roster, assign reviewers, check conflicts and completeness | Approve content or override a failed checklist |
| Publisher | Publish an approved immutable version; record release reference | Publish draft, in-review, rejected or evidence-incomplete content |
| Owner | Appoint/revoke role holders, approve roster changes and resolve escalations | Bypass mandatory subject review, rights or safety gates |

The author cannot act as subject reviewer, independent reviewer or publisher on the same course/version. The coordinator cannot approve the review they coordinated. The publisher must be distinct from the author and approving subject reviewer.

## Roster record
Schema: `docs/course-review-roster.schema.json`. A roster has a stable ID/version, lifecycle (`draft`, `active`, `suspended`), one coordinator, and reviewer/publisher appointments. Reviewer appointments carry expertise areas, credential-evidence reference, appointment reference, active state and conflict declaration. A draft may have incomplete assignments; an active roster requires an active coordinator and at least one active subject reviewer, with active conflicts cleared. A suspended roster cannot be used for new assignments. Preserve historic roster versions.

**Institution-specific names and appointments are intentionally not populated.** The Owner must appoint the actual coordinator and subject experts before the pilot roster becomes active. No appointments are asserted by this document.

## Review decision states
The existing `olib-course-review/1` record retains `not-reviewed`, `in-review`, `reviewed`, `rejected`. The only allowed transitions are `not-reviewed → in-review`; `in-review → reviewed | rejected | not-reviewed`; `rejected → not-reviewed` only after a new course version; and `reviewed → in-review` for a new round. No direct `not-reviewed → reviewed` transition is allowed. A decision applies only to its recorded course version and content hash. Any content change requires a new version and review round. A review record is not a digital signature.

## Evidence and audit
Every completed decision must retain course/package ID, version and SHA-256; roster ID/version and reviewer reference; expertise scope and conflict check; checklist results and evidence references; decision, UTC timestamp and rationale; rejection reason and failed items where applicable; and links to corrections/new review rounds.

The current CLI records course version/hash, checklist, reviewer string, date and rejection reason. It does **not** bind a roster ID/person reference, enforce independent-review appointments or store a full append-only audit chain. Until integrated, the coordinator must retain a restricted cross-reference between the CLI record and roster appointment. The CLI does not authenticate a reviewer.

## High-risk and conflict handling
- High-stakes, contested or safety-sensitive content requires both a subject reviewer and an independent reviewer.
- A declared or unassessed conflict disqualifies an appointment from that review; the coordinator reassigns.
- Missing expertise/evidence, unresolved conflict or incomplete checklist leaves the item `in-review`; no exception may approve it.
- Appeals go to an independent reviewer not involved in the original decision. Preserve the original decision.
- Rights, provenance, accessibility and safety gates remain separate; subject approval cannot override a failed gate.

## Roster changes and open actions
Roster activation, amendment, suspension and revocation require an Owner-authorised change record with old/new versions, effective date, reason and appointment evidence references. Never rewrite historic decisions to hide corrections; use a new version and review round.

Before pilot use: (1) Owner appoints coordinator and subject experts by area; (2) institution verifies appointments and credential evidence; (3) Owner defines high-risk scope and appeal authority; (4) review tool is extended to bind roster ID/person reference, conflict checks and append-only decision events.

Until actions 1–2 are complete, the roster remains draft and no pilot course may be represented as institutionally reviewed under this governance contract.
