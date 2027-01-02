# BASE-03.N01 — Frozen live QA baseline matrix

**Status:** Procedure frozen; execution not performed by this subtask.  
**Target:** https://offline-course-library.vercel.app and the corresponding PR preview when explicitly identified.  
**Scope:** Phase 1 live-site QA planning and evidence capture.  
**Related existing procedures:** [QA-BASELINE](../../docs/QA-BASELINE.md), [QA-BROWSER-MATRIX](../../docs/QA-BROWSER-MATRIX.md), [QA-SCREEN-READER](../../docs/QA-SCREEN-READER.md), [QA-SERVICE-WORKER](../../docs/QA-SERVICE-WORKER.md).

## 1. Purpose and boundary

This document freezes one repeatable matrix for the BASE-03 live QA rerun. It consolidates the existing procedures; it does not claim that any browser, device, accessibility, persistence, backup or offline test has passed. The historical results in `docs/QA-BASELINE.md` are dated observations and must not be copied forward as current results.

Use synthetic course content and fictional learner/profile names only. Never enter real learner records, credentials, tokens, private keys or personal data. Run destructive steps only in a disposable browser profile with no data the tester needs to keep.

## 2. Required run metadata

Create one run record before testing. A run without the required metadata is **not run** for release-evidence purposes.

| Field | Required value |
|---|---|
| Run ID | Unique identifier, e.g. `BASE03-YYYYMMDD-01` |
| Environment | Production or named PR preview; include full URL |
| App revision | Exact deployed Git commit SHA; do not infer from branch name |
| Run date/time | ISO 8601 with timezone |
| Tester | Role or team; do not publish personal contact details |
| Device | Manufacturer/model and device class; no serial numbers |
| OS | Name and exact version/build where visible |
| Browser | Name and exact version |
| Viewport | CSS width × height, device scale factor if known |
| Network | Online, offline or throttled; describe method |
| Profile | Fresh/disposable profile; identify any storage reset |
| Evidence location | Link/path to sanitized screenshots, console output and notes |

## 3. Browser and device coverage

Run the core smoke journey on each available target. A missing device is recorded `N — not run/unavailable`, never inferred from another browser.

| Target ID | Platform | Browser / mode | Minimum coverage | Priority |
|---|---|---|---|---|
| B1 | Windows desktop | Chrome stable | Core journey, storage, offline, console | Required |
| B2 | Windows desktop | Edge stable | Core journey, storage, offline, console | Required |
| B3 | Desktop | Firefox stable | Core journey, storage, offline, console | Required |
| B4 | macOS desktop | Safari stable | Core journey, storage, offline, console | Required where device available |
| B5 | Android physical phone | Chrome stable | Install, persistence, offline, restore | Required |
| B6 | iPhone physical phone | Safari | Persistence, offline limitations, restore | Required |
| B7 | iPhone physical phone | Home Screen installed PWA | Launch, storage continuity, offline | Required |

Record actual model, OS and browser versions in every run. Do not substitute emulation for physical-device coverage in B5–B7. Emulation may be used for exploratory checks and must be labelled as emulated.

## 4. Viewport coverage

At minimum, test the following CSS viewport widths in a desktop browser and capture a screenshot at each width. On phones, record the actual viewport and device scale factor rather than claiming an exact desktop viewport.

| Width | Layout intent | Checks |
|---:|---|---|
| 360 px | Narrow mobile | No horizontal page overflow; navigation and primary actions remain reachable |
| 768 px | Tablet / compact window | Navigation, split panes and content remain usable; no clipped controls |
| 1280 px | Desktop | Full navigation and content layout; no overlap or unexpected empty panel |

Repeat the 360/768/1280 checks in light and dark themes. Also test browser zoom at 200%; test 400% where the browser/device supports it. Record a failure with screenshot and the affected control/route.

## 5. Functional smoke matrix

Run these cases for each browser target B1–B7 where the platform supports the operation. Mark unsupported platform behavior as `N` with an explanation, not `P`.

| Case | Area | Procedure | Expected result | Evidence |
|---|---|---|---|---|
| F01 | First load | Open the target URL in a clean profile while online | Library loads; no page-level horizontal overflow; no uncaught console error | URL, revision, console capture, screenshot |
| F02 | Import | Import `examples/sample-course.md` | Validation completes; sample course appears; no partial/corrupt library state | Sanitized import result screenshot |
| F03 | Learning journey | Open course, read a section, complete a recap | Content renders; score/result is coherent; next-step behavior follows the course rules | Screenshots and observed result |
| F04 | Retry | Submit an unsuccessful recap and retry | Feedback is visible; retry works; prior state is not corrupted | Result screenshot |
| F05 | Persistence | Refresh, close/reopen tab, then restart browser | Course and saved progress remain available | Before/after screenshots; browser/profile metadata |
| F06 | Offline after warm-up | Load online, confirm shell/course available, disable network, reload and navigate | App and previously available course remain usable offline; no false claim that uncached content is available | Network state, screenshot, console |
| F07 | Cold offline | In a fresh profile with no cached app, open while offline | Honest offline/unavailable message; no claim that uncached app data exists | Screenshot |
| F08 | Backup | Create a full backup in disposable profile | A backup file is produced and can be identified; no personal data included | File name, size and sanitized screenshot |
| F09 | Restore | Restore the backup into a separate clean disposable profile | Expected course/progress returns; invalid file does not partially overwrite state | Before/after evidence; restore result |
| F10 | Storage permission | Request persistent storage where supported | Browser response is accurately displayed; denial/unsupported is not treated as grant | Screenshot and browser result |
| F11 | Private mode | Open in private/incognito mode | App either works with clear persistence limitation or clearly reports saving unavailable | Screenshot |
| F12 | Update notice | With an update available, keep a tab open and revisit | Notice appears as designed; no unsolicited reload; learner input/progress is not silently lost | Revision pair, screenshot, steps |
| F13 | Error handling | Attempt malformed course/package input using approved test fixtures | Input is rejected safely with a useful message; existing library data remains intact | Fixture ID and result |
| F14 | Console/network | Inspect console and failed requests during F01–F13 | No unexplained uncaught errors or unexpected failed first-party requests | Sanitized console/network log |

## 6. Accessibility matrix

Automated checks are useful but do not replace assistive-technology testing. For each manual run, record the actual assistive technology and version.

| AT ID | Platform | Assistive technology | Minimum journey |
|---|---|---|---|
| A1 | Windows | NVDA + Firefox | Navigate screens, search, open course, submit recap, backup status |
| A2 | Windows | NVDA + Chrome | Same core journey |
| A3 | Windows | JAWS + Chrome (if available) | Same core journey; otherwise record unavailable |
| A4 | macOS | VoiceOver + Safari | Navigate screens, course tabs, results and backup status |
| A5 | iOS | VoiceOver + Safari | Open course, navigate controls, read result and offline notice |
| A6 | Android | TalkBack + Chrome | Open course, navigate controls, read result and offline notice |

For each AT run verify: meaningful accessible names/roles/states; logical focus order; visible focus for keyboard operation; screen changes announced once without re-reading the whole page; headings and landmarks; form errors and status messages; 200% zoom/reflow; contrast and target size. Record exact spoken/announced behavior for failures. Use the detailed steps in `docs/QA-SCREEN-READER.md`.

## 7. Service-worker and offline matrix

Use the detailed procedure in `docs/QA-SERVICE-WORKER.md`. The minimum live checks are:

- Worker activates and the expected current shell cache exists; obsolete app cache is not used.
- Warm online session can reload and open previously available course content offline.
- Cold offline profile gets the app's offline page/message rather than an unexplained browser error.
- A 5xx, slow response or captive-portal response does not replace the saved app shell with invalid content.
- Returning online recovers normally.
- Update notice does not auto-reload or discard unsaved learner input.
- Existing unrelated caches are not deleted.

Capture browser/version, cache names, network condition and the observed outcome. A unit test with fake cache/network objects is not live-browser evidence.

## 8. Result vocabulary and evidence rules

Use exactly one status per case and target:

- `P — PASS`: the expected result was observed in the named environment and evidence is attached.
- `F — FAIL`: the expected result was not met; attach reproduction steps and sanitized evidence, then link a finding/issue.
- `N — NOT RUN`: not executed, unsupported or unavailable; state why. Never count this as a pass.
- `B — BLOCKED`: could not execute because of a documented dependency or environment blocker; name the blocker and owner role.

A case is not a pass if evidence is missing, the app revision is unknown, or the result is inferred from another browser. A screenshot alone may not prove persistence/offline behavior; include the steps and state transition. For failures, record severity (P0/P1/P2/P3), affected target(s), first observed revision, reproducibility and finding/issue ID. Avoid screenshots containing account names, email addresses, learner IDs or other personal data.

## 9. Evidence ownership and handoff

| Evidence item | Responsible role | Reviewer / acceptance |
|---|---|---|
| Desktop browser runs B1–B4 | QA tester | QA lead checks metadata, evidence and defects |
| Physical mobile runs B5–B7 | Device QA tester | QA lead checks real-device proof and limitations |
| Accessibility runs A1–A6 | Accessibility tester | Accessibility reviewer checks announced behavior and defects |
| Findings and severity | QA lead | Engineering owner confirms triage and links fixes |
| Consolidated report | QA lead | Project owner accepts the evidence summary |

Role assignments must be filled in before execution. This matrix does not assign named individuals or imply that a device is available.

## 10. Completion gate and report format

BASE-03.N01 is complete when this matrix is reviewed and frozen, its linked procedures are checked for consistency, and the evidence fields/status vocabulary are agreed. It does **not** complete BASE-03 or its live QA rerun.

The downstream run subtasks must publish `docs/QA-BASELINE.md` with:

1. Run metadata and deployed commit for every environment.
2. P/F/N/B results by target and case, including unavailable devices.
3. Defect links and severity for every failure.
4. Sanitized evidence references.
5. A concise pass/fail/not-run count; do not combine N/B with P.
6. Explicit limitations and a statement that historical 2026-11-02 observations are not current results.

**Exit condition for BASE-03:** all required browser/device coverage is either executed with evidence or explicitly recorded unavailable; P0/P1 issues are resolved and retested; backup/restore is verified; outstanding limitations are accepted by the owner. A frozen matrix alone does not satisfy this exit condition.
