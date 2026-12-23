# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- docs: `docs/DATA-CLASSIFICATION.md` revision 1.1 (22 Dec): adds `lastPos` (T2.1), the course-file download and source retention (T1.12a), and the API-11 erasure design to the inventory and findings (F1 now Medium). Docs only.
- Tenant configuration contract `olib-tenant-config/1` (CFG-01): a JSON schema, a pure validator with defaults, strict unknown-field and secret-field rules, a migration chain and a rollback helper in `config/tenant/`, an example and tests. docs/TENANT-CONFIG.md. **Not wired:** nothing in the app reads it, so behaviour is unchanged.
- backend: retention and erasure in the database (API-11): a per-tenant retention setting, a batch purge of expired events, and erasure of one learner's events, group links and identity link, run by a new narrow `app_retention` role. No new SECURITY DEFINER function. Tested on PGlite only; no scheduler or endpoint yet. Migration 0005 with a rollback (erased data cannot be restored).
- backend: signed package release verification (API-05): `backend/packages/` checks an ES256 signature, a keyring with active, retired and revoked keys, the manifest hash, withdrawal and rollback. 23 tests and ADR-0004 on key handling (accepted by the owner). Public keys only, no private key anywhere, not wired into the app. No migration or stored-data change. Rollback: delete `backend/packages/`, its test and the ADR.
- docs: owner decisions of 21 Dec 2026 recorded: script hashes for the CSP, the browser floor for packages, open sign-up for the pilot, and who holds the admin credentials (as a role).
- backend: database half of the audit log (API-09): trigger-written, append-only, admin-readable record of membership, group and tenant changes, plus `app.audit_event` for explicit events; 12 tests. Not deployed; the app does not use it.
- backend: authentication baseline (API-03): token verification (RS256/ES256 only, audience, issuer, lifetime), PKCE and redirect helpers, user resolution with no automatic account linking and no email stored; 24 tests; ADR-0003 (email sign-in for the pilot, accepted for the pilot only). Library code only; not deployed; the app does not use it.
- Activity registry (PKG-05a): the pure data half of the activity framework in the CORE block: `ACT` (the 16 package types), `actInfo`, `actItems` (stable part ids taken from the package data), `actItemKey` (one collision-free key per course, activity and part; draft until RT-03) and `actFallback` (plain text for an activity the app cannot show: never a solution, hint answer or test assertion). Nothing calls it yet; no stored data changes; 87 tests.
- Self-check questions in tests (T1.3b, F-03): a module recap now adds up to 2, and a course practice test up to 3, of the questions that are not scored by rules (short answer, rubric, code), after the scored ones in their own "Self-check (not scored)" section. Not-yet-seen ones come first. The results show your answer next to the model answer or criteria. They never change the score, the 80% module gate, the domain table or the "unanswered" prompt, and are not stored except that their ids join the existing `seen` list. No new stored field, so no migration; rollback: revert the commit. Changes the practice-test e2e count from 4 to 5 fieldsets for the sample course.
- Security headers (T1.16, F-15): `vercel.json` now sends a Content-Security-Policy (default deny; the app's two inline scripts allowed by hash, no `unsafe-inline` or `unsafe-eval` for scripts; no remote hosts; `frame-ancestors 'none'`), `X-Frame-Options: DENY` and `Cross-Origin-Opener-Policy: same-origin`. A unit test fails when an inline script is edited without updating its hash; a Chrome test runs the app under the policy. `docs/SECURITY-HEADERS.md` has the directives, the rollback and what was not tested. Gate file `vercel.json`: high tier. Rollback: revert, or remove the CSP header.
- Roadmaps: a step that names a course resolves to the active profile's own copy of it when there is one (an exact ID, an alias, or the copy made by the T1.6b ownership rule), and says "your copy, ID …". Another profile's copy is never used; with no own copy the lookup is unchanged. No stored field changed (T1.22c).
- Course ownership on import: only the profile that uploaded a course can replace or reset it. Another profile importing the same course ID now gets its own, separate course (ID plus `--` and its profile ID) instead of silently overwriting the owner's course; the preview says so, and a profile that cannot see a hidden course learns nothing about its owner. Reset for every profile applies to public courses only; for a hidden course only the owner's own progress is reset, and other profiles that unlocked it are only cleaned of removed or changed modules. The library list and the course page show each course's ID and owner's name, and the search matches both. No stored field changed (T1.6b).
- Re-importing a course that is already in the library now compares the two versions and shows what changed (modules and questions). When questions changed, the default is to reset progress for that course for every profile; you can choose to keep it instead, in which case only removed modules and modules whose recap questions changed are cleared. A safety copy of the current data is offered first. Practice history and achievements are always kept. No stored field or format changed (T1.6, BASE-07, finding F-06).
- docs: REIMPORT.md, the rules, defaults, limits and rollback (T1.6).
- A schema support matrix (T7.20d): `SUPPORT`, `SUPPORT_TYPES` and a pure `supportCheck(contract, version)` in the CORE block say which generator contract versions this app knows (Course Schema v1, `olib-package/2`, `olib-activity/1`, `olib-diagnostic/1`, category pack 1, the 16 activity types). `docs/CONTRACTS.md` section 14 has the table. Tests keep the matrix, the doc, the validator's constants and all golden fixtures in step. Nothing calls it yet, so no import behaviour changes. No stored data, no gate file. Rollback: revert the commit.
- Each imported course now keeps the Markdown file it came from (`src`) and the parser version (`pv`). A new "Course file (.md)" button on the course page downloads the original file unchanged. At start-up, courses with a saved source are rebuilt when the parser version is newer, only if module and question ids stay the same (nothing runs yet, because no parser change is pending). Backups carry both fields (T1.12a).
- Resume learning (T2.1): the library shows a "Continue where you left off" card for the newest section you chose (course, section, how long ago); one tap opens it. The app remembers one position per course (`lastPos`: section id and time), set when you choose a section, step to another section while searching, or mark a module done or not done, and once when a course with no position is first opened. It is cleared by a course reset, kept in full backups (the newer position wins on a merge), and never offered for a locked section, a removed section or a hidden course you may not see. Nothing is sent anywhere. docs/METRICS.md and the Privacy help list the new field.
- docs: `docs/STORAGE-V2.md`, the design note for storage v2 (T1.12b): separate stores for courses and progress, a copy migration to a new database `olib-v2` with full verification, read-only mode on failure, and the rollback rule. Proposed, no code (T1.12b).
- docs: owner decisions recorded (21 Dec 2026): ADR-0002 accepted (own reader, native inflate, same-origin worker, feature detection), the package signing key is held by the owner, first identity provider, and the full backup may keep diagnostic answer keys (ADR-0001 table).
- docs: `docs/DATA-CLASSIFICATION.md` (STR-05, draft): a classification scale, the inventory of what the app, the hosting and the draft backend keep, what must never sync, retention, deletion and consent proposals, 12 findings and a list of decisions for the owner and counsel. Not legal advice; not yet reviewed (STR-05).
- backend: database half of the sync batch endpoint (API-07): an append-only events table and an idempotent, retry-safe batch ingest function with per-event accept/duplicate/reject reasons, field allow-list, server-derived tenant and learner, and batch limits; 21 tests. Not deployed; the app does not use it.
- backend: tenant authorisation in the database (API-04): a server-derived request context `app.begin_request`, role rules inside a tenant (admin, instructor, learner), owner-only owner changes, and a cross-tenant regression suite (18 more tests). Not deployed; the app does not use it.
- A notice when a new version of the app has been installed: it offers "Reload now" (saves first) or "Later" and never reloads by itself; the page also asks for an update check when you return to it. docs/QA-SERVICE-WORKER.md lists the checks to do by hand in real browsers (T1.13a).
- Backup screen: a Storage section shows whether the browser keeps this app's data and an estimate of the space used. A button, never an automatic request, asks the browser to keep the data and reports the answer plainly (kept, granted, denied, not supported, failed); every message says it is not a backup. The backup reminder now comes after 7 days, instead of 14, when the browser is known not to keep the data. Nothing new is stored, and no backup or storage format changed (T1.10, BASE-06).
- docs: STORAGE-PERSISTENCE.md, what is read, when the browser is asked, the reminder rule and the limits (T1.10).
- docs: ADR-0002 (proposed) on how to read a course package: tests of fflate on crafted archives, options, and a proposed design (own central-directory reader plus native inflate) (PKG-03b, step 1).
- backend: database foundation for the hosted control plane (tenants, users, memberships, groups; forced row level security; rollback file) with 17 isolation tests, in a separate `backend/` folder. Not deployed; the app does not use it (API-02).
- A ZIP reader in the CORE block (`zipScan`, `zipExtract`, `pkOpen`): reads a `.olib.zip` with archive-level safety rules, a hard output cap per entry and a CRC-32 check, then runs the package validator. No screen, storage or worker yet; no new dependency (PKG-03b).
- docs: ADR-0001 (accepted, free-tier only) for the first hosted backend and hosting, and a backend threat model with a named test per control. Docs only; nothing is built (API-01).
- A package validator in the CORE block (`pkValidate`, `pkHashes`, `pkVerify`): checks a list of already-read archive entries against Package Schema v2 (safe paths, layout, size and ratio limits, manifest, activity envelopes, pointer lines, asset rules, SVG and simulation safety). It reads no ZIP, stores nothing and has no screen yet; the signature is not checked. A golden package from the generator's own builder is added as a test fixture (PKG-03a).
- A Backup screen: "Back up everything" saves one full backup file (all profiles, courses, progress, categories, roadmaps, settings) after checking that the file can be read back. Restore checks a chosen file first, shows what it holds, and offers Merge or Replace everything. Replace needs a full backup, a ticked confirmation, and prepares a safety copy of the current data as a download first. A reminder on the Library screen appears when no backup exists, the last one is old, or much new progress has been made. The Import screen's "Backup file (JSON)" choice uses the same check and restore (T1.9b, BASE-06).
- MIT License
- Branch protection on `main` (PR required, linear history)
- Vercel preview deployments per PR
- docs: METRICS.md, the definitions of the product and learning metrics and a draft event dictionary (T6.1).
- docs: REVIEW-WORKFLOW.md, the course review states, checklist and where the state is recorded (T7.19).
- docs: EVALUATION.md, the pilot evaluation protocol: design, success thresholds, consent and data protection (T6.6).
- tests: edge-case fixtures and 46 parser and renderer tests, including pinned known defects (T0.5b).
- docs: CONTRACTS.md, the contracts between the course generator and the app, with versions and known mismatches (T7.20a).
- docs: LEARNER-MODEL.md, the design of topic mastery and the learner model (T3.1).
- tests: the generator skill’s four golden fixtures run through the importer, with the results pinned (T7.20c).
- tests: end-to-end check that diagnostic answers stay out of the reader, find and exports (T1.4c).
- tests: end-to-end check of the stored-progress migration (T1.2c).
- Full backup build, validation and merge functions with tests; no screens yet (T1.9a).
- docs: PILOT-EXPORT.md, the pilot results file: format, consent text and reader rules (T6.7s).
- A pure function that selects the unscored questions for the self-check section (T1.3a).
- Embed protocol `olib-embed/1` (INT-03): a pure validator in the CORE block and `docs/EMBED-PROTOCOL.md`. It defines the six app events and the one parent message, accepts a message only from the expected window and an exact allowed origin, and rejects anything with extra or wrong fields, other versions, the wrong direction or a repeated sequence number. **Not wired:** nothing in the app sends or listens yet, so behaviour is unchanged; embed mode waits for INT-01 and INT-02. Draft, needs security review.
- Deployment configuration contract (DEP-01, draft): `docs/DEPLOYMENT-CONFIG.md`, a variable registry `config/env.registry.json`, a generated `config/env.example` (names only), and a dependency-free checker `tools/envcheck.mjs` (also `node tools/envcheck.mjs --env production`). It validates an environment by type, environment and least privilege, never prints or logs a value (secrets are wrapped), and refuses a secret inside a public value. The package signing key, held offline by the owner (ADR-0002 section 8), is on a list of names that must never be set in any environment. A unit test scans every text file in the repository for credential shapes. **Nothing reads these variables yet**; the app and `backend/` are unchanged. No gate file touched. Needs security review.

### Changed
- Service worker (`sw.js`, cache `olib-shell-v2`; T1.13a): only a plain 200 answer from our own site is saved, never one marked no-store or private; a redirected answer is saved as a clean copy so WebKit accepts it; the page is saved only if it contains the app container (a Wi-Fi sign-in page cannot replace it); page loads fall back to the saved copy when the network fails, is slower than 4 seconds, or answers 5xx; with nothing saved, a short offline page replaces the browser error; manifest and icon load from the saved copy and refresh in the background; saves are kept alive with `waitUntil` and a full cache cannot break the page; old `olib-shell-*` caches are deleted and caches of anything else are left alone; `/api/` paths, requests with Authorization or Range, other methods and other sites are not touched; install fails cleanly (old worker stays) if a shell file is missing.
- Accessibility (T1.19, finding F-18): `<main>` is no longer a live region, so a redraw is not re-announced as a whole page. When you move to another screen (library, a course, a quiz, its results, import, export, backup, history, achievements, help), keyboard focus moves to that screen's heading; not on first load and not on redraws inside a screen. One hidden polite live region announces short messages once: backup made, restore finished or refused, the result of checking a file, the answer to "Ask the browser to keep this data". The library has a visually hidden "Library" heading, the course title is exposed as a level-2 heading, and the footer status is a status. docs/QA-SCREEN-READER.md lists the checks to do by hand with real screen readers (not run yet).
- Export screen: the progress backup row now says what it holds (the progress of every profile, without courses) instead of "the current profile". The file itself is unchanged (T1.9b).
- `.gitignore` normalized (LF, deduped, added test output dirs)
- Deploy workflow documented as PR-based
- docs: METRICS.md v0.2: the owner's decisions, the dated records the app stores today, and M3 and M6 made precise (T6.1b).
- docs: REVIEW-WORKFLOW.md v0.2 uses the generator's real review fields and values (T7.19b).
- docs: EVALUATION.md v0.3 agrees with PILOT-EXPORT.md v0.2 (T6.6c).
- Wording about hiding courses and about privacy is honest: a hidden course is hidden from other profiles on this device, not secured; Help has a new Privacy section; the footer says profiles have no passwords (T1.14).

### Fixed
- The diagnostic answer key is now also read from the `| P | Ans | Domain |` table of section 0.6, for items the `Answers:` line does not cover. The line wins if they disagree; the import report says when the table was used and warns about conflicts and unreadable rows. A table-only diagnostic is now usable, so its questions and answer table no longer show in the About page (T7.1, PKG-01).
- Existing learners are no longer locked out of course modules that have no scored questions (T1.2b). The one-time repair runs for every profile on the device.
- Quiz answers are kept if the screen redraws; submitting with unanswered questions now asks first, and unanswered items show as "Not answered" in the results (T1.8).
- A file that cannot be read now says so and adds nothing; an unexpected error shows a banner with Reload and Dismiss instead of failing silently (T1.17).
- Screen readers get names, roles and states for progress bars, navigation, the current page and section, locked modules and path pills, and a skip link is the first tab stop; nothing changes visually (T1.21).
- Typing in “Find in this course” no longer redraws the page: the caret, selection and scroll position stay where they are (T1.5).
- The module recap test prefers questions you have not seen; an import warns when a module has fewer than 3 scored questions (T1.7).
- A course keeps the course_id of its Library Data as an alias; a roadmap step finds a course by its id or its alias; a roadmap with a non-Latin title and no id gets a stable id (T1.22b).
- Diagnostic questions and their answer key no longer appear inside module text (reader, find-in-course, PDF and Word export) for newly imported courses (T1.4). Courses already imported keep the old text until the stored-source update (T1.12).
- Roadmaps now show how many of their courses are in your library, and the roadmap Help text matches how missing courses are counted (T1.1b).
- Course files with Windows (CRLF) or old Mac line endings now import instead of stopping with “No Module N sections were found” (T1.4b).
- The roadmap percentage label says that each missing required course counts as one module (T1.1c).
- Courses with titles that have no Latin letters get their own stable id instead of sharing an empty one; the import screen says when a file will replace a course in the library (T1.22).
- Numeric keys with an exponent are read correctly; repeated module numbers give a warning; very long option lines no longer slow the import; “(about 1 hour)” is accepted (T1.23).
- The floating, hover-only "?" help button is replaced by visible "ⓘ" buttons (44 px, with a text name) next to each help topic (T1.20).
- Saving is now a queue: one write at a time, with rapid changes merged into one follow-up write that holds the latest state (50 quick saves made 50 writes before, 2 now). A write that gets no answer after 8 seconds is given up on, so one stuck write cannot stop later saves. When the page is hidden or closed and a change is not confirmed yet, the app writes once more (best effort: the browser does not promise to finish a write while a page unloads). No stored-data change (T1.11).

### Security
- Rotated Vercel OIDC token (old `.env.local` removed)

## [v0.1.0-baseline] - 2026-11-01

### Added
- Initial release: single-file offline course library
- Service worker (`sw.js`) with network-first navigation caching
- Web App Manifest (`manifest.webmanifest`) + SVG icon
- Vercel configuration (`vercel.json`) with security headers
- Sample course (`examples/sample-course.md`)
- Technical analysis (`docs/ANALYSIS.md`)
- Implementation task plan (`docs/IMPLEMENTATION-PLAN.md`)

### Infrastructure
- GitHub repository created and linked to Vercel
- Production deployment at https://offline-course-library.vercel.app