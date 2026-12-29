# Implementation Execution & Merge Plan v1.0

**Project:** Offline Course Library → Embedded, Offline-first Learning Infrastructure Platform  
**Roadmap authority:** `Learning_Infrastructure_Product_Blueprint_v1.5.md`  
**Status snapshot:** user-supplied GitHub status JSON dated 2026-12-29 (based on Blueprint v1)  
**Repository checked:** `UmairAhmed1310/offline-course-library`, default branch `main`  
**Repository baseline observed:** `ad553a7255747175f46a278472230252c74debd5` (PR #109 merge)  
**Plan status:** Initial execution decomposition; not a declaration that listed work is complete.

## 1. Purpose and source precedence

This document converts roadmap work into small, independently reviewable PR units. It does not replace Blueprint v1.5 or the supplied status snapshot.

Precedence:
1. Blueprint v1.5 controls product scope, architecture, phase gates and acceptance intent.
2. The supplied 2026-12-29 status JSON controls the historical names and statuses of existing subtasks.
3. Live GitHub state controls current branches, PRs, commits and merge facts.
4. This document adds only new subtasks, using `.N##` identifiers. It must never rename, renumber, delete, or rewrite an existing subtask or its recorded status.

A task absent from the old snapshot is `not_in_snapshot`, not `not_started`. A PR being open is not merged; a delivered artifact is not necessarily merged; a merged implementation is not proof that its deployed acceptance test passed.

## 2. Live repository reconciliation (checked 2026-12-30)

| Item | Live observation | Planning treatment |
|---|---|---|
| Main baseline | `ad553a7255747175f46a278472230252c74debd5` | Anchor for this initial reconciliation. |
| PR #109 | Merged; API-02/04, API-06 and API-08 routes | Do not reimplement. Add deployed-route and tenant-negative verification where still outstanding. |
| PR #108 | Merged; PKG-20e, CFG-03b, CFG-06, CFG-10 work | Preserve as merged implementation; retain parent acceptance/review obligations. |
| PR #107 | Open; PKG-07b–07e, PKG-08/08b | Existing in-flight work. Do not create duplicate subtasks. Verify required checks and merge/review status before downstream assignment. PR body records 1,677 tests, 1,669 pass, 0 fail, 8 todo; preview/device/screen-reader checks remain unverified. |
| PR #85 | Open draft; BASE-05 required CI gate | Existing in-flight work. Do not duplicate. Merge only after all four required jobs and aggregate gate pass. Current PR snapshot reports `mergeable=false`. |
| `index.html` | PR #107 work is based on current main; historical RT-01 dependency may have changed | Recheck current branch/PR dependencies before starting RT-01 step 2; do not assume the old blocker remains. |

**Important limitation:** the user-provided status JSON was supplied in chat, not as a repository file. This plan records its date and preservation rules; it does not silently rewrite or upload a replacement status file. The live repository root did not expose a canonical `PROJECT_EXECUTION_STATUS.json` at that exact path. Keep the user's original status record unchanged until its actual canonical location/schema is confirmed.

## 3. Subtask identity and status rules

- Existing subtask: retain exact original label and status; no ID is retrofitted if it had none.
- New subtask: `<PARENT-ID>.N##`, e.g. `BASE-03.N01`.
- `.N##` sequence is append-only per parent. Never recycle an ID.
- Status vocabulary for new records: `not_started`, `in_progress`, `in_review`, `merged`, `blocked`, `deferred`, `not_in_snapshot`.
- A new subtask is not marked `merged` until its PR is merged into the agreed base branch.
- A parent task is not complete merely because its subtasks merged; its Blueprint v1.5 acceptance evidence and gate must also pass.

## 4. Claude Free-window / merge-sized work standard

The target is **one bounded, reviewable unit per agent work window**, leaving a clean handoff during usage pauses. This is a sizing discipline, not a guarantee about Claude's usage limits or elapsed time.

| Size | Boundary | Rule |
|---|---|---|
| S | One isolated file/module or one documentation decision; low coupling | Default unit. One PR. |
| M | One bounded behavior spanning a small number of files with explicit tests | One PR only if the change remains independently reviewable; otherwise split. |
| L | Cross-cutting schema, security, migration, multi-module or end-to-end change | Never assign as one agent ticket. Split into S/M units first. |

Every ticket must state: **one outcome; in-scope paths/modules; exclusions; dependencies; acceptance checks; test command(s); evidence to attach; rollback/compatibility note if relevant.** Avoid broad instructions such as “finish sync”, “improve security”, or “complete Phase 2”.

### Compact task card template

```md
### PARENT.N## — Short outcome
- **Goal:** one observable result.
- **Depends on:** IDs or `none`.
- **Scope:** named modules/files; exclusions stated.
- **Accept:** 2–5 binary checks, including regression/negative case where relevant.
- **Verify:** exact test/lint/build/manual command or evidence procedure.
- **Merge:** focused PR, CI green, reviewer approval, changelog/evidence updated.
```

## 5. Universal PR and merge contract

1. Start from current `main`; check open PRs and avoid overlapping files/behavior.
2. One subtask per PR by default. A PR may bundle only tightly coupled subtasks explicitly listed together in this plan.
3. Keep the diff focused. No drive-by refactor, dependency upgrade or unrelated formatting.
4. Add/update tests with the behavior. Include negative/security cases for trust boundaries.
5. Run the repository's relevant scripts from `package.json`; report exact commands and results. Never claim tests were run if they were not.
6. PR body includes parent/subtask ID, purpose, scope, exclusions, test evidence, known limitations and rollback/migration impact.
7. CI must pass; skipped/cancelled required jobs are not success. Resolve review comments or document accepted risk.
8. Merge only after required review and branch checks. Do not merge a draft or non-mergeable PR.
9. After merge, record PR URL, merge commit, CI run, evidence path and resulting status. Update parent status only when its full acceptance is met.
10. For docs-only work, validate links, IDs, consistency and markdown formatting; still use a PR when repository governance requires it.

## 6. Execution sequence — first merge queue

This sequence is deliberately narrower than the entire roadmap. It closes current in-flight work, establishes evidence, then moves through the v1.5 first institutional release boundary. Do not start deferred P2/marketplace/self-hosting/social work to fill an agent window.

### Queue A — close and verify current work

| New ID | Outcome | Depends on | Acceptance / merge evidence |
|---|---|---|---|
| BASE-05.N01 | Verify PR #85 CI gate behavior | Existing PR #85 | Unit, E2E, backend and lint jobs all run; aggregate gate fails on any non-success; merge only after green checks/review. Do not duplicate PR code. |
| PKG-07.N01 | Complete PR #107 review/merge checklist | Existing PR #107 | Confirm CSP/header rules, simulation sandbox boundary, Python read-only behavior, resources link and CI; record preview/device/screen-reader gaps separately; merge only after checks/review. |
| BASE-10.N01 | Resolve T2.3a/T2.3b review feedback | Existing T2.3a/T2.3b PR | Review comments resolved; profile/header behavior regression-tested; focused PR if fixes required. |
| BASE-10.N02 | Finish profile deletion safety flow | Existing T2.3c in progress | Confirm explicit confirmation, correct profile targeting, no accidental learner-data deletion, persistence and regression tests. |
| BASE-01.N01 | Close credential rotation evidence | Existing credential rotation proof | Rotate affected credentials through provider controls; verify deployment secrets updated; record date/owner without recording secret values. |
| PKG-11.N01 | Close package security review evidence | Existing F3 SVG review | F3 SVG finding merged; malicious SVG/HTML fixtures reject or sanitize as specified; reviewer signs off residual risk; no unsupported “secure” claim. |
| API-02.N01 | Verify deployed membership routes | PR #109 merged | Deploy correct backend revision; smoke-test authenticated membership routes; record environment/commit/results; distinguish merged from deployed. |
| API-06.N01 | Verify deployed assignment routes | PR #109 merged | Create/read/update assignment in test tenant; enforce membership/role checks; record route evidence. |
| API-08.N01 | Verify deployed reporting routes | PR #109 merged | Staff-only report access, tenant scope and empty/error cases tested; record route evidence. |
| API-04.N01 | Run cross-tenant negative route suite | API-02/04 routes merged | Tenant A cannot read/write Tenant B member, assignment or report identifiers; tests fail closed and are CI-backed. |

### Queue B — Phase 1 evidence and release baseline

| New ID | Outcome | Depends on | Acceptance / merge evidence |
|---|---|---|---|
| BASE-03.N01 | Freeze live QA matrix | BASE-03 existing checklist | Matrix names browsers/devices, viewport, online/offline, persistence, import, accessibility and evidence owner. |
| BASE-03.N02 | Run Chromium desktop live baseline | BASE-03.N01 | Version-pinned run; screenshots/logs; defects linked to findings register. |
| BASE-03.N03 | Run Firefox desktop baseline | BASE-03.N01 | Same smoke path; actual result recorded; no inference from Chromium. |
| BASE-03.N04 | Run Safari/iOS baseline | BASE-03.N01 | Real Safari/iOS device or explicitly record unavailable; test install, offline storage and resume. |
| BASE-03.N05 | Run Android real-device baseline | BASE-03.N01 | Actual device/browser and OS recorded; offline and storage recovery checked. |
| BASE-03.N06 | Publish QA baseline report | BASE-03.N02–N05 | `docs/QA-BASELINE.md` records pass/fail/not-run, environment, build/commit, defects and limitations. |
| BASE-06.N01 | Execute browser backup-save round trip | Existing T1.9–T1.12 | Save, export, clear/reinstall where safe, restore and verify data/package/event integrity in a real browser. |
| BASE-06.N02 | Add backup corruption/partial-restore fixtures | BASE-06.N01 | Corrupt/truncated/unsupported backup is rejected safely; no partial destructive overwrite. |
| BASE-08.N01 | Verify deployed CSP and security headers | Existing PWA/security work | Capture headers from production and preview; compare to policy; document deliberate exceptions and remediation. |
| BASE-09.N01 | Complete screen-reader smoke pass | Existing accessibility implementation | Keyboard + screen reader through primary learner journeys; record browser/AT, defects and known limitations. |
| BASE-11.N01 | Finalise learner usability script | Existing learner baseline | Five-user protocol, consent, tasks and success/assistance/time measures approved before sessions. |
| BASE-11.N02 | Run learner sessions and publish findings | BASE-11.N01 | Five representative sessions or justified deviation; critical blockers assigned; no fabricated results. |
| BASE-12.N01 | Finalise staff workflow script | Existing admin discovery | Provision/invite, assign, inspect progress, intervene and export scenarios defined. |
| BASE-12.N02 | Run staff workflow sessions | BASE-12.N01 | Three staff sessions or justified sample; workflow map, failure points and acceptance criteria recorded. |
| BASE-13.N01 | Audit public product claims | Existing claims register | Each claim linked to evidence level, scope, supported matrix, owner and review date; unsupported claims removed/qualified. |
| BASE-15.N01 | Create release evidence folder/template | Existing release smoke task | `docs/release-evidence/` template captures environment, URL, commit, browser/device, timestamp, checks and result. |

### Queue C — Phase 2 pilot package and publication controls

| New ID | Outcome | Depends on | Acceptance / merge evidence |
|---|---|---|---|
| PKG-03.N01 | Finish hostile archive fixture coverage | Existing PKG-03 03a–03f | Traversal, duplicate paths, symlink, oversized entry, zip bomb, malformed archive and Unicode path fixtures; bounded resource use. |
| PKG-03.N02 | Add importer property/fuzz regression harness | PKG-03.N01 | Reproducible seed/corpus; crashes and unsafe writes fail CI; corpus retained. |
| PKG-11.N02 | Complete package security sign-off | PKG-03.N01, PKG-07.N01 | Threat tests, fuzz results and residual risks reviewed; approval recorded before third-party package enablement. |
| PKG-16.N01 | Freeze UG-001 package scope and manifest | STR-03 pilot brief; PKG-20 | One institution-approved course/package; outcomes, activities, assets, diagnostics and required review fields listed. |
| PKG-16.N02 | Complete pilot course content draft | PKG-16.N01 | Draft has measurable outcomes, prerequisite logic, examples, practice, feedback and assessment alignment. |
| PKG-16.N03 | Run expert review and close critical findings | PKG-16.N02, PKG-26 | Named subject expert; rubric completed; critical defects closed; reviewer/date/version recorded. |
| PKG-16.N04 | Run learner usability sessions | PKG-16.N03, BASE-11 protocol | At least five sessions; module-one task success, assistance, time and issues recorded. |
| PKG-16.N05 | Publish pilot report | PKG-16.N04 | `PILOT-REPORT.md` separates observed facts, sample limitations, defects and recommendations. |
| PKG-17.N01 | Generate catalogue quarantine report | Existing catalogue data | Enumerate placeholder, duplicate, weak mapping, credit-hour anomaly, prerequisite and rights-unknown records; do not delete source. |
| PKG-17.N02 | Apply learner-visible quarantine rules | PKG-17.N01, PKG-30 | Disallowed nodes absent from browse/search/assignment; raw records retained; exception audit present. |
| PKG-19.N01 | Define reviewer roster and decision states | Existing review tool | Named roles, checklist, rejection reasons, approval authority and provenance fields documented. |
| PKG-21.N01 | Define outcome-skill mapping schema | STR-10; taxonomy decision | Stable IDs/version, many-to-many links, unknown/stale ID behavior and provenance documented. |
| PKG-22.N01 | Add mandatory provenance/rights manifest checks | PKG-20 contracts | Missing licence/permission, author/source, reviewer state or asset attribution blocks publication. |
| PKG-23.N01 | Add package accessibility metadata validator | PKG-20 contracts | Language/dir, captions/transcripts, alt text and keyboard requirements validated; human-review status remains explicit. |
| PKG-24.N01 | Implement release state transition contract | PKG-19.N01, PKG-20 | Draft→review→approved→published/deprecated/withdrawn transitions; invalid transitions rejected and audited. |
| PKG-26.N01 | Publish pilot instructional-design rubric | STR-09; PKG-16.N01 | Binary critical criteria and scored noncritical criteria; expert sign-off required. |
| PKG-27.N01 | Define published-content change impact record | PKG-20, PKG-24 | Version bump, affected outcomes/items/skills, learner-history preservation and regression requirement documented. |
| PKG-28.N01 | Define freshness/withdrawal policy | PKG-22, PKG-24 | Owner/review/expiry fields; withdrawal prevents new assignments without silently rewriting existing learner history. |
| PKG-29.N01 | Add producer-consumer golden package fixtures | PKG-20 | Builder output and importer consume same version-pinned fixture set; schema/manifest/assets/diagnostic/answer-key checks in CI. |
| PKG-30.N01 | Add learner catalogue release gate | PKG-17.N01, PKG-22, PKG-24 | CI rejects learner-visible pilot catalogue with unreviewed, placeholder, duplicate-unresolved, weak-mapped or rights-unknown nodes. |

### Queue D — Phase 3 offline runtime and sync completion

| New ID | Outcome | Depends on | Acceptance / merge evidence |
|---|---|---|---|
| RT-01.N01 | Recheck runtime extraction boundary | Existing RT-01 step 2; current main | Confirm pending index.html dependency is merged; publish file/module boundary and regression baseline before code split. |
| RT-01.N02 | Extract one pure core module | RT-01.N01 | Move one cohesive pure logic unit; no UI/storage side effects; existing behavior tests pass. |
| RT-01.N03 | Extract renderer registry boundary | RT-01.N02 | Registry contract stable; current renderers load without behavior drift; tests cover missing renderer fallback. |
| RT-04.N01 | Freeze sync request/response contract | RT-03; API-20 | Event identity, device sequence, package/schema versions, acknowledgements, retryability and reject reason codes documented. |
| RT-04.N02 | Implement client sync transport adapter | RT-04.N01, API-07 | Sends bounded batches; handles timeout/network loss; study remains usable offline. |
| RT-04.N03 | Implement retryable vs terminal failure states | RT-04.N01, API-20 | Stable mapping; terminal failures visible; retry backoff bounded; events retained. |
| RT-04.N04 | Implement idempotent acknowledgement application | RT-04.N02 | Duplicate acknowledgement/replay cannot duplicate projection or lose pending events. |
| RT-04.N05 | Add sync replay/restart integration tests | RT-04.N02–N04 | Offline queue survives reload/restart; duplicate, partial and out-of-order responses tested. |
| RT-05.N01 | Add quota UX and persistence diagnostics | Existing RT-05a/05b | Quota/persistence status understandable; failure never reports a successful save when not durable. |
| RT-08.N01 | Execute supported browser/device matrix | Existing checklist; BASE-03 matrix | Actual device runs, limitations and evidence stored; no “supported” label without run. |
| RT-14.N01 | Automate offline lifecycle happy path | RT-02–RT-07 | Install/download/disconnect/study/assess/restart/reconnect/sync/reconcile passes in browser automation. |
| RT-14.N02 | Add interrupted lifecycle and conflict cases | RT-14.N01, API-20 | Network loss, stale package, duplicate replay and rejected event recover safely; no silent accepted-event loss. |
| RT-15.N01 | Test quota, interrupted write and eviction recovery | RT-05, RT-14 | User gets actionable state and export/recovery route; corrupted state is not silently accepted. |

### Queue E — Phase 4–6 institutional integration readiness

| New ID | Outcome | Depends on | Acceptance / merge evidence |
|---|---|---|---|
| API-03.N01 | Deploy and verify real OIDC configuration | Existing auth baseline | Hosted callback/issuer/client settings configured safely; login, expiry, logout and invalid state tests pass. |
| API-03.N02 | Add auth negative/session lifecycle tests | API-03.N01 | Expired, revoked, wrong-tenant and replayed session cases denied; no secrets in logs. |
| API-10.N01 | Add backend alert ownership and thresholds | API-10 Part 1 | Named alert owner, threshold, runbook and test signal for critical API/DB/sync failures. |
| API-11.N01 | Resolve erasure command review hold | Existing held erasure command | Review scope, dry-run, authorization, audit and backup-retention semantics; do not run destructive production operation during review. |
| API-17.N01 | Publish role-resource-action matrix | API-02/04 | Learner/instructor/reviewer/admin/support matrix; deny-by-default and tenant boundaries explicit. |
| API-17.N02 | Add negative workflow tests to CI | API-17.N01 | Cross-tenant, privilege escalation and direct-ID access attempts denied for each sensitive route. |
| API-19.N01 | Exercise incident/support tabletop | Existing runbook draft | Simulate sync/data exposure incident; roles, evidence preservation, notification and recovery actions recorded. |
| API-20.N01 | Align sync reject codes across client/server | RT-04.N01, API-07 | Retryable/terminal reason codes match docs and tests; safe learner/staff messages avoid leaking sensitive detail. |
| API-21.N01 | Add missing security abuse fixtures | Existing API-21 plan | Forged postMessage, cross-tenant IDOR, replay, package tamper and size-limit fixtures run in CI. |
| CFG-02.N01 | Connect tenant branding loader to app | Existing loader part 1 | Tenant theme applies from validated config; missing/invalid config safely falls back. |
| CFG-03.N01 | Connect policy config to runtime | Existing policy config | Supported feature/role policies affect runtime; unknown critical policy fails closed; last-good behavior retained. |
| CFG-04.N01 | Implement config history admin read view | Existing CLI history | Admin can inspect version, author, approval and diff; no mutation in this subtask. |
| CFG-04.N02 | Implement guarded config approval/rollback action | CFG-04.N01 | Authorized approval, validation, audit and rollback to last-good version tested. |
| CFG-10.N01 | Hold first productisation review | Existing routine/checker | Review at least one real fit-gap; classify core/config/extension/bespoke; record decision and owner. |
| INT-02.N01 | Wire parent-origin allowlist to deployment | Existing policy | Per-tenant CSP/frame-ancestors output matches allowlist; unauthorized parent blocked in browser test. |
| INT-03.N01 | Wire validated postMessage protocol to app | Existing protocol | Exact origin/source/schema/payload checks; reject wildcard target origin and malformed messages. |
| INT-04.N01 | Validate first-party subdomain need and setup | Customer requirement | Do only with pilot domain/owner; DNS/TLS and storage-origin decision recorded. |
| INT-13.N01 | Run first-party offline handoff acceptance | INT-01–03; RT-14 | Storage-blocked iframe shows online-only state; explicit PWA handoff works; offline package run, sync and return tested. |

### Queue F — Pilot and commercial evidence

| New ID | Outcome | Depends on | Acceptance / merge evidence |
|---|---|---|---|
| STR-02.N01 | Prepare interview guide and evidence template | STR-01 | Buyer/learner/admin prompts, workflow mapping and willingness-to-pay evidence fields approved. |
| STR-02.N02 | Conduct and synthesise buyer interviews | STR-02.N01 | Notes and evidence strength recorded; no interest statement mislabelled as paid demand. |
| STR-03.N01 | Finalise institution pilot brief | Existing draft | Scope, named sponsor/reviewer, data roles, learner recruitment, support, success thresholds and change control present. |
| STR-03.N02 | Obtain institutional approval/signature | STR-03.N01 | Written agreement and named accountable contacts; otherwise pilot deployment remains blocked. |
| STR-05.N01 | Identify privacy counsel/reviewer | Existing draft | Named qualified reviewer and review scope; no invented counsel approval. |
| STR-05.N02 | Close privacy review findings | STR-05.N01 | Data map, retention, controller/processor assumptions and notices updated; open issues assigned. |
| STR-08.N01 | Refresh competitor capability register | STR-13; GTM-18 | Dated source, edition, capability, native/partner/configured, confidence and buyer implication recorded. |
| STR-13.N01 | Establish competitor register schema | STR-08.N01 | Register template and update cadence approved; “not found” is not treated as proof of absence. |
| GTM-01.N01 | Freeze pilot measurement definitions | STR-09; STR-03 | Baseline, completion, offline success, sync integrity, learning measure, retention, support burden and consent defined before launch. |
| GTM-13.N01 | Agree numeric stop/revise/proceed thresholds | GTM-01.N01, STR-03 | Institution/vendor approve thresholds before results; changes require dated amendment. |
| GTM-02.N01 | Run institutional deployment rehearsal | API/CFG/INT/DEP readiness | Provision, brand, identity, assignment, package delivery, reporting and rollback tested in staging. |
| GTM-02.N02 | Go live with approved pilot tenant | GTM-02.N01, signed STR-03 | Joined learner/admin workflow available in agreed environment; release evidence retained. |
| GTM-03.N01 | Set up pilot issue/feedback log | GTM-02.N02 | Each issue tagged defect/content/integration/training/enhancement with severity and owner. |
| GTM-14.N01 | Run learner and staff acceptance | BASE-11/12; GTM-02.N02 | Five learner and three staff sessions or approved sample deviation; institution signs off critical journey. |
| GTM-04.N01 | Publish pilot outcome report | GTM-03.N01, GTM-14.N01 | Activation, completion, offline, sync, learning, retention, support and FDE costs; limitations included. |
| GTM-05.N01 | Record buyer paid-conversion decision | GTM-04.N01 | Named buyer/budget owner, price, procurement path, objections and written decision; no false customer claim. |
| GTM-19.N01 | Measure differentiation against baseline | GTM-01.N01 | Predefined offline/recovery/integrity/sync/integration/control/cost measures; comparable baseline cited. |
| GTM-20.N01 | Complete competitive readiness review | GTM-02/04/05/16/17/19 | All v1.5 gate evidence reviewed; failed criteria keep product in controlled pilot. |

## 7. Work not to start yet

- Course production waves and broad catalogue expansion before the single UG-001 package passes the Phase 2 hard gate.
- LTI, OneRoster or bespoke ERP connector without a named partner requirement and approved scope.
- Dedicated database, self-hosting, disconnected licensing or marketplace without paying-customer/procurement evidence.
- Credentials, opaque mastery scoring, social feeds, leaderboards or AI-generated learner recommendations before validated data, safeguarding and governance gates.
- Large analytics/event-streaming infrastructure before pilot load justifies it.

## 8. Decomposition of remaining roadmap tasks

The tables in Section 6 fully specify the first critical-path and known-gap units. For roadmap parents not listed there, create `.N##` units **when their phase entry gate is met**, using the compact card template and this fixed split:

- **Decision/content/governance parent:** evidence collection → draft/decision → review/approval → publication/evidence.
- **Code/API parent:** contract/fixture → smallest vertical implementation → negative/regression tests → integration/deployment verification.
- **Operational/pilot parent:** checklist/protocol → controlled execution → findings/remediation → signed evidence/report.
- **Deferred P2 parent:** keep `deferred`; do not create speculative implementation tickets until the named customer or phase gate activates it.

This staged rule avoids generating hundreds of speculative tickets for features explicitly deferred by v1.5. It does not change the parent task list or existing subtasks. The full v1.5 roadmap contains STR-01–13, BASE-01–15, PKG-01–30, RT-01–16, API-01–21, CFG-01–12, INT-01–13, DEP-01–07, GTM-01–20, SKL-01–12 and RPT-01–13. The later-phase legacy T3/T4/T5/T6 work remains governed by the Blueprint's stated deferral order and must not be silently promoted into the first-release critical path.

## 9. Phase gate evidence checklist

| Gate | Evidence required before marking met |
|---|---|
| Phase 0 | Buyer/segment, signed or explicitly blocked pilot scope, ADR coverage, privacy/data classification, commercial and competitor assumptions documented. |
| Phase 1 | Live QA baseline, P0/P1 defects dispositioned, backup/restore browser proof, required CI gate, learner/admin journey evidence, release smoke. |
| Phase 2 | One approved UG-001 package; importer/activity contract/security/accessibility/review/publication gates pass; no disallowed learner-visible catalogue nodes; pilot report. |
| Phase 3 | Versioned shared runtime; offline lifecycle, restart, recovery and sync reconciliation pass on declared browser matrix. |
| Phase 4 | Two-tenant isolation and role-negative tests; OIDC; idempotent sync; deployed routes; runbooks. |
| Phase 5 | Template-based tenant config, approval/rollback and fit-gap/IP classification proven. |
| Phase 6 | Secure embed and first-party offline handoff; one real integration only if pilot partner requires it. |
| Phase 7 | Supportable hosted tier; self-host work remains gated by customer demand. |
| Phase 8 | Joined staff→learner→offline→sync→staff workflow accepted; pilot thresholds/report; buyer commercial decision. |
| Phase 9 | Only after validated pilot data and explicit demand; skills/evidence and credential claims governed. |
| Phase 10 | Accepted pilot and commercial decision; operational assurance and second-tenant repeatability evidence. |

## 10. Status update protocol

After every merge, update only the corresponding new subtask's status and evidence fields. Never edit the original historical subtask name/status. Record:

```json
{
  "subtask_id": "BASE-03.N02",
  "status": "merged",
  "pr": "https://github.com/owner/repo/pull/123",
  "merge_commit": "<sha>",
  "checks": ["<workflow/check name>"],
  "evidence": ["docs/QA-BASELINE.md#chromium-desktop"],
  "updated_at": "<ISO-8601 UTC>"
}
```

Use actual IDs, URLs, hashes and timestamps only. Keep the original 2026-12-29 snapshot immutable; subsequent updates belong in a new dated status snapshot or append-only execution log.

## 11. Immediate next assignments

1. Finish review/CI for PR #107 and #85; do not duplicate their work.
2. Complete BASE-10 profile deletion and review items, and close BASE-01 credential rotation evidence.
3. Deploy and verify PR #109 routes; then run API-04 cross-tenant negative tests.
4. Execute BASE-03 live QA and BASE-06 browser backup round trip.
5. Close PKG-03/PKG-11 hostile-package security evidence before expanding the pilot content.
6. Freeze and review the one UG-001 package; then complete learner sessions and report.

**Plan governance:** this file is a living decomposition, not permission to bypass Blueprint gates. Reconcile live GitHub before each assignment, keep each PR small, and preserve existing task history.