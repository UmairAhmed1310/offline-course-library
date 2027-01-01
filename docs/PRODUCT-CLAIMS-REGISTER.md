# Public product claims register

**Task:** BASE-13.N01 — Audit public product claims  
**Review date:** 2026-12-31  
**Accountable owner:** owner  
**Reviewer:** security reviewer  
**Product snapshot:** package version `0.1.0`; source baseline `main@3d4317301d310f8187b6552a31f47b7ba19286dc`  
**Audit surfaces:** repository `README.md`, application metadata/footer and user-facing help in `index.html`.  
**Status:** Initial repository-copy audit. This is not a deployed-product, customer-acceptance or learning-outcome review.

## 1. Rules

This register follows Blueprint v1.6:

- **D — Designed:** a specification, policy or task exists; it does not imply a current capability.
- **I — Implemented / fixture-implemented:** code or fixtures exist; deployed end-to-end behavior is not thereby proven.
- **V — Verified:** repeatable evidence exists for the exact version, environment, device and workflow.
- **A — Accepted:** a named customer/institution or authorised reviewer accepts the verified workflow against agreed criteria.
- **O — Outcome-evidenced:** measured learner/institution outcomes are recorded with method, cohort/context and limitations.

Framework status is recorded separately. For this audit, **Unverified** means the current public deployment/version and declared target matrix have not been evidenced end-to-end. Do not infer `Verified`, `Accepted` or `Outcome-evidenced` from code, documentation, fixtures or an open PR.

The evidence ledger created under BASE-13.N02 is currently in PR #119 and has not yet been merged to `main`; its `records` collection is empty. Therefore this register does not invent EV IDs. Add stable `EV-YYYY-NNNN` references only when the corresponding evidence record is retained in the merged ledger.

## 2. Claims found in public copy

| Claim ID | Public claim / source wording | Source location | Maturity | Framework status | Scope and conditions | Supported version / matrix | Evidence and test method | Owner / review date | Limitations and disposition |
|---|---|---|---|---|---|---|---|---|---|
| CL-BASE13-001 | “offline-first”; locally stored course content can be read offline once the app shell and course are available | README introduction; `index.html` description/OG description; offline banner | I | Unverified | Static PWA on a browser/device where the app shell and imported course are available locally | `0.1.0`; no browser/device support matrix is yet verified | Source: `sw.js`, `index.html`; existing automated evidence is summarised in [FINDINGS-STATUS](./FINDINGS-STATUS.md). Run version-pinned online/offline startup and learning tests on each declared target. | owner / 2026-12-31 | Browser cache, storage and service-worker behavior vary. Does not mean every browser/device or every feature works offline. Keep the conditional wording; do not advertise universal offline compatibility. |
| CL-BASE13-002 | No application backend or accounts; course content and progress are stored locally and are not transmitted by the app to an application backend | README introduction and “Where data lives”; `index.html` metadata/footer and Privacy help | I | Unverified | Current static single-page app; local browser data only. User-initiated backup/export files may be saved or shared outside the browser. | `0.1.0`; browser/device matrix not verified | Source inspection: `index.html` privacy/help and storage code; [METRICS](./METRICS.md) documents local-only design. A deployment/network capture is still required to verify the exact release. | owner / 2026-12-31 | Does not mean the hosting provider serves no files, or that exported files stay on-device. Browser users/devtools can read stored data. The copy has been qualified to refer to an application backend and user-controlled exports. |
| CL-BASE13-003 | Progress is stored per browser profile and per device | README introduction, “Where data lives” and “Limitations” | I | Unverified | One browser profile on one device; no cross-device sync | `0.1.0`; no supported browser matrix | [STORAGE-PERSISTENCE](./STORAGE-PERSISTENCE.md), [FINDINGS-STATUS](./FINDINGS-STATUS.md), IndexedDB and fallback implementation in `index.html`. Verify refresh, tab close/reopen and browser restart on each target. | owner / 2026-12-31 | Browser storage can be blocked, cleared or evicted. Memory fallback does not survive page close. Never promise durable retention without a backup. |
| CL-BASE13-004 | Backup and restore can preserve the library; export produces progress/report files | README “Where data lives” and “Import/export”; app Backup/Export screens | I | Unverified | User-initiated local backup/restore and listed export types in the current prototype | `0.1.0`; no cross-browser restore matrix verified | [FINDINGS-STATUS](./FINDINGS-STATUS.md) records automated backup coverage; [STORAGE-PERSISTENCE](./STORAGE-PERSISTENCE.md) records persistence limitations. Run a real-browser backup/restore round trip and retain the file/result metadata. | owner / 2026-12-31 | No server-side backup. Export is not the same as a full backup. Browser/device round-trip and recovery behavior remain to be verified. |
| CL-BASE13-005 | Markdown course files can be imported and read; the parser reports malformed/unreadable input | README “What it does” and “Course file format”; app Import screen | I | Unverified | The documented Markdown subset and supported schema/fixtures; not arbitrary document formats | `0.1.0`; current automated test configuration only | Parser implementation and repository fixtures; [FINDINGS-STATUS](./FINDINGS-STATUS.md). Verify representative valid and malformed files in the deployed target environment. | owner / 2026-12-31 | README wording must not imply unrestricted Markdown or universal compatibility. Keep the format limitations and warning behavior visible. |
| CL-BASE13-006 | Practice tests and module recaps score learner responses; a recap pass uses the configured 80% threshold | README “Practice tests” and “Module recaps”; app assessment UI | I | Unverified | Local rule-based assessment over the questions included in an imported course | `0.1.0`; no deployed assessment matrix verified | Assessment code and tests; [FINDINGS-STATUS](./FINDINGS-STATUS.md). Verify the scoring/recap workflow against the exact release. | owner / 2026-12-31 | A score or completion record is not proof of learning gain, assessment validity, retained knowledge or mastery. Do not use efficacy language. |
| CL-BASE13-007 | Hidden-course visibility is a local password lock, not encryption | README “Profiles” and “Limitations”; `index.html` Help and Privacy text | I | Unverified | Hides a course from other profiles in the same browser; stored data remains readable to someone with browser/devtools access | `0.1.0`; no security certification or independent security test | [SECURITY-HEADERS](./SECURITY-HEADERS.md) explicitly says headers are not a security review; app help explains the hash limitation. | owner / 2026-12-31 | Do not describe this feature as encryption, authentication, secure storage or protection from a device/browser administrator. |
| CL-BASE13-008 | No formal accessibility conformance claim is made | No WCAG 2.2 AA or accessibility certification claim found in reviewed public copy | D | Unverified | Keyboard/focus and screen-reader implementation details are not equivalent to conformance | No supported AT/browser matrix verified | [QA-SCREEN-READER](./QA-SCREEN-READER.md) says manual assistive-technology checks remain to be run; [FINDINGS-STATUS](./FINDINGS-STATUS.md) includes historical automated results and manual gaps. | owner / 2026-12-31 | Do not claim WCAG 2.2 AA, screen-reader compatibility or accessibility certification until the defined audit and manual AT matrix are completed. |
| CL-BASE13-009 | No supported browser/device compatibility claim is made | README has no published support matrix; existing browser checklist is an unfilled manual procedure | D | Unverified | Automated Playwright project definitions are not physical-device or deployed compatibility evidence | No supported matrix established | [QA-BROWSER-MATRIX](./QA-BROWSER-MATRIX.md), [playwright.config.js](../playwright.config.js). Capture exact OS/browser/device versions and run results before publishing support. | owner / 2026-12-31 | Do not imply Safari, Firefox, iOS, Android or all-browser support from emulation/configuration alone. |
| CL-BASE13-010 | No institutional-readiness, interoperability or production multi-tenant claim is made | README and current app surface describe a static local prototype; no such public claim was found | D | Unverified | Current app has no application backend, accounts, tenant isolation, SSO or production institutional admin workflow | Not applicable to current prototype; no integration matrix | [README](../README.md), [ANALYSIS](./ANALYSIS.md), [SECURITY-HEADERS](./SECURITY-HEADERS.md). | owner / 2026-12-31 | Do not position this prototype as institution-ready, an LMS/ERP integration, secure multi-tenant service or standards-interoperable platform. |
| CL-BASE13-011 | No measured learning-effectiveness, mastery or retention outcome claim is made | README describes diagnostics, recaps and flashcards, but does not claim measured efficacy | D | Unverified | Local features and progress records only; no pilot outcome evidence | No learner cohort or outcome evidence | [METRICS](./METRICS.md) and [EVALUATION](./EVALUATION.md) define future measures and explicitly identify missing outcome data. | owner / 2026-12-31 | Do not claim improved learning, mastery, retention or transfer until a valid, measured and appropriately limited evaluation exists. |

## 3. Public copy changes made in this task

- Replaced the absolute “private” / “Nothing leaves the device” metadata wording with conditional local-storage wording and an explicit statement that local data is not encrypted.
- Replaced the footer's absolute “All data stays on this device” wording with a scoped statement: course content and progress are stored in the browser, the app does not transmit them to an application backend, user-exported files may be saved/shared, and local data is not encrypted.
- Updated the README introduction and data-location section to distinguish the static hosted site from an application backend, and to state that offline reading depends on the app shell and course being available locally.
- No runtime behavior, assessment rules, stored-data format or security configuration was changed.

## 4. Publication guardrails

Until stronger evidence is retained:

1. Use “local-first” and conditional offline wording; do not claim universal offline/device compatibility.
2. Say “no application backend or accounts,” not “no server” without qualification.
3. State that local browser data and exported files are not encrypted; hidden-course visibility is not security.
4. Describe tests, diagnostics and progress as implemented product features, not validated learning outcomes or mastery.
5. Do not claim WCAG 2.2 AA, institutional readiness, multi-tenancy, SSO, LTI, OneRoster or interoperability.
6. Keep `Unverified` as the framework status until repeatable evidence for the exact deployed version/environment/device/workflow is retained.
7. Re-review this register at the Phase 1 gate and whenever public copy or product scope changes.

## 5. Validation and remaining work

- Audited README, `index.html` metadata/footer/privacy copy, current package version and relevant QA/security/storage/metrics documentation.
- Confirmed the current Playwright config defines browser projects; no physical-device or deployed pass is inferred from that configuration.
- Verified that the evidence ledger exists on the BASE-13.N02 branch/PR #119 only; its records are empty and no EV IDs are assigned here.
- No browser/device test was run as part of this documentation/copy audit.
- The register is an initial audit of repository public copy, not a legal, privacy, accessibility or security certification. Owner/reviewer should confirm the wording and the publication surface list before the Phase 1 gate.
