# Data classification and privacy inventory (STR-05)

**Status:** Draft 1.1, 22 Dec 2026, base `main` at `d319f92`. Draft 1 (21 Dec) was written on `67da62b`; this revision adds what merged since (T2.1, T1.12a, API-11) and changes nothing else. Written by a developer chat. **Not reviewed by the owner, the security reviewer or counsel.**
**This is not legal advice and it does not claim that the product complies with any law.** Every role, retention period and consent rule below is an
**assumption or proposal** until the owner and qualified counsel confirm it for the jurisdiction of the first customer.

**Evidence labels.** **[verified]** = I read it in the code or the migrations, or ran it. **[reported]** = stated in another project document, not checked by me.
**[unverified]** = could not be checked here (hosting provider, real browsers, a deployed database).

**Related documents.** `docs/METRICS.md` (section 1.1, what the app stores; section 7, privacy rules), `docs/EVALUATION.md` (section 7, ethics and consent),
`docs/PILOT-EXPORT.md` (section 6, what is never in a results file), `docs/THREAT-MODEL-backend.md` (assets, data lifecycle), `docs/adr/ADR-0001-backend-and-hosting.md`,
`docs/EMBED-PROTOCOL.md`, `docs/STORAGE-PERSISTENCE.md`. Where those documents already decide something, this one repeats it with a pointer and does not change it.

---

## 1. Summary

1. **Today nothing leaves the device.** `index.html` makes no network request of its own (no `fetch`, no analytics, no third-party script or font) and the service worker only
   fetches the app's own four shell files **[verified]**. The backend (`backend/`) is a database design with tests; nothing is deployed and no client talks to it **[verified]**.
2. **Everything the app keeps is readable by anyone who can use the browser profile**: no encryption, profiles have no passwords, "hidden" courses are only obscured with a
   non-cryptographic hash **[verified; and said honestly in Help]**.
3. **The riskiest things are files, not storage.** A full backup and the safety copy before "Replace everything" contain every profile, every course with its answers and diagnostic
   keys, and the hidden-course hashes, as plain text, in the Downloads folder **[verified]**. File names carry the profile name **[verified]**.
4. **Before any learner data is synced** the project needs: a learner-deletion design (none exists, the draft schema cannot delete events), an updated privacy notice, the owner's
   answers to the questions in section 10, and counsel's view on roles (section 3). The footer sentence "All data stays on this device" must change in the same patch that first sends data.
5. Twelve findings are listed in section 9. One was rated High (F1, learner deletion) and is now Medium: the database side was designed by API-11, the operator path is not built; none is a defect in a released product, because nothing syncs yet. F11 was closed by the owner's decision of 21 Dec.

---

## 2. Classification scale

One scale for everything the project holds. A learner under 18 raises the class of that learner's data by one level (C2 is handled as C3), because the owner has said minors are possible
(`docs/EVALUATION.md` 7.1) **[reported]**.

| Class | Name | What belongs here | Rules |
|---|---|---|---|
| **C0** | Public | Application code, example courses, public documents, the four cached shell files | No restriction |
| **C1** | Operational | Data with no link to a learner: tenant name and slug, schema versions, cache names, error codes, protocol versions, library indexes without names | May be logged. May leave the device. Do not combine with C2 |
| **C2** | Learner data | Anything that describes a person's learning or can identify them: profile names, progress, scores, attempts, diagnostic results, review dates, device and membership identifiers, events, group membership | Stays on the device unless an institution contract or explicit consent says otherwise. Never in analytics by default. Needs a deletion path. Not in logs. Small groups (under 5) are not reported (METRICS 7) |
| **C3** | Restricted | Answer keys and diagnostic keys; the content of hidden or private courses and their password hashes; password hashes or secrets of any kind; signing keys, service credentials and tokens; the table linking a pilot code to a person; any C2 data about a learner under 18 | Never synced by default. Never in telemetry. Never in a URL. Never in logs. Access is logged. Held only where the owner has approved |

**Content attribute (separate from class).** Course text, questions and media may belong to a third party. The blueprint says the customer or the real rights holder owns it and
grants a limited licence to host, package and deliver. Treat course content as **customer content**: it is C2-or-lower for privacy purposes, but it carries an IP obligation, and
its answer keys are C3.

---

## 3. Roles by delivery mode (assumptions to confirm with counsel)

The blueprint (contract pack, "Customer data") already assumes that **the customer or the relevant data controller owns learner data and the company processes it only to provide the
service**. Nothing here goes beyond that.

| Mode | Who decides why the data is processed (assumed controller) | Company role (assumed) | Data flow today |
|---|---|---|---|
| Standalone, one person, one device (the prototype today) | The person using the device | Software supplier. The hosting provider serves the page (section 5) | None leaves the device |
| Pilot with a university (`docs/EVALUATION.md`) | The university (the pilot lead speaks for it). The learner consents | Software supplier; receives nothing unless a learner hands over a results file | Manual results file, not built (T6.7) |
| Hosted, branded, institution tenant | The institution | Processor (DPA, subprocessors: the hosting and database providers) | Not built: needs API-03, API-07 HTTP side, RT-04 |
| Embedded in a partner platform | The institution; the partner platform may be a joint controller or a subprocessor, to be decided per contract | Processor for what the runtime holds | Draft protocol only (INT-03) |
| Customer-managed or self-hosted | The customer | Supplier; no access to data | Not offered |

**Open (owner and counsel):** the jurisdiction and data-location rules of the first customer; who is controller for a learner in an embedded deployment; whether minors take part
(`docs/THREAT-MODEL-backend.md` section 7) **[reported]**.

---

## 4. Inventory A: data on the learner's device

All of this lives in one IndexedDB database `olib`, object store `kv`, key `s` (one object, `S`), unless a row says otherwise **[verified: `db.open`, `db.set`]**.

| ID | Data | Where and what it holds | Class | Leaves the device? | Who can read it | Deleted by |
|---|---|---|---|---|---|---|
| A1 | Profiles | `S.profiles`: id and a **free-text name** ("Me" by default). The new-profile field has no length limit; a backup keeps the first 40 characters. Could be a real name | C2 (C3 if a minor) | Only inside a backup or progress file (A11) | Anyone using the browser profile | Browser site data. **The app has no way to delete or rename a profile** [verified: no such action] |
| A2 | Active profile and settings | `S.active`; `S.cfg`: module-lock setting and the last-backup record `{t, n}` (time and progress count) | C1 | Inside a full backup | Same | Browser site data |
| A3 | Course content | `S.courses[]`: parsed course text, lessons, quiz items, explanations; owner profile and visibility; category; import time; its source Markdown (`src`, the file exactly as imported, kept for every new import since T1.12a) and the parser version (`pv`), plus an alias | Customer content | Inside a full backup | Same | "Remove course" (owner profile) |
| A4 | Answer keys | Inside each course: quiz answers and the **diagnostic keys** | **C3** | Inside a full backup (the owner decided on 21 Dec that the file may keep them, F11) | Same | With the course |
| A5 | Hidden-course secrets | `salt` and `ph` (a 53-bit non-cryptographic hash of salt + password; salt from `Math.random`) for a hidden course | **C3** (obscurity only) | Inside a full backup | Same. A hash that weak can be guessed | With the course |
| A6 | Progress per profile and course | `S.prog[profile][course]`: modules done and when first done, best recap score and tries, practice-test attempts (time, correct, total, judge version, level, attempt number), the latest diagnostic (time, score, ids of missed items, flagged topics), flashcard review stage and due times, completion records (time, stars, best score), ids of questions seen, attempt number, and the last section the learner chose in each course with its time (`lastPos`, T2.1) | C2 | Inside backups and the progress backup | Same | Course reset (clears most; keeps `att` and `ach`), remove course (keeps history marked removed), site data |
| A7 | Unlocked hidden courses | `S.unl[profile]`: ids of hidden courses this profile unlocked. `S.gone`: ids of removed courses | C3 (it names hidden courses) | Inside a full backup | Same | Site data |
| A8 | Categories and roadmaps | `S.cats`, `S.roads`: names, structure, steps | C1 (may name a programme) | Export and backup | Same | Site data |
| A9 | Migration marks | `S.migEmptyPool2`: module ids marked done by a one-off repair | C2 | Inside a full backup | Same | Site data |
| A10 | In-progress answers | `V.run` and `V` (view state): typed quiz answers not yet submitted, search text, open screen. **Memory only, never written** (only `S` is written by `db.set`) **[verified]** | C2 | No | The open page | Closing or reloading the page |
| A11 | **Downloaded files** | See A11a to A11e below. They are ordinary files in the learner's Downloads folder, outside the app's control | see rows | They are files: they can be emailed, synced to a cloud drive, backed up by the operating system | Anyone with the file | The learner, by hand |
| A11a | Full backup `olib-backup-<UTC date and time>.json` | Everything in A1 to A9 for **all** profiles, hidden courses included | **C3** | Wherever the learner puts it | Plain text | By hand |
| A11b | Safety copy `olib-safety-copy-<UTC date and time>.json` | The same, of the state that "Replace everything" overwrote | **C3** | Same | Plain text | By hand |
| A11c | Progress backup `progress-backup-<profile name>-<date>.json` | The progress (A6) of **every** profile; no courses. **The file name holds the active profile's name** | C2 | Same | Plain text | By hand |
| A11d | Progress report `progress-<profile name>-<date>.md` | Modules, stars and practice tests of the current profile. **The file name holds the profile name** | C2 | Same | Plain text | By hand |
| A11e | Categories, roadmaps, library index | `categories.md`, `roadmaps.md`, `library-index.md`: structure, course ids and titles, hours, counts | C1 | Same | Plain text | By hand |
| A11f | Course file `<course title>.md` (button "Course file (.md)" in a course, T1.12a) | The course's source exactly as imported, **including quiz answers and diagnostic keys**. The button exists only inside the course view, which the active profile can open only if it may see the course; the file name comes from the course title, not from a profile name **[verified: `index.html`, handler `mdx`]** | **C3** (answer keys) | Same | Plain text | By hand |
| A12 | Cache Storage `olib-shell-v2` | `/`, `/index.html`, the manifest and the icon. No learner data **[verified: `sw.js`]** | C0 | No | Anyone using the browser | Next update; site data |
| A13 | Browser-held flags | Whether storage is persistent (`navigator.storage.persisted()`), quota estimates. Read from the browser each time, not saved by the app (T1.10) | C1 | No | The browser | n/a |
| A14 | Files the learner imports | Read, parsed, then only the parsed form is kept (A3) | Customer content | No | n/a | n/a |

---

## 5. Inventory B: hosting and delivery

| ID | Data | Detail | Class | Evidence |
|---|---|---|---|---|
| B1 | Page requests at the hosting provider | Any static host records at least the time, address, path, browser identifier and the requesting network address of each request. The page, the manifest, the icon and `sw.js` are requested, so the host sees that this address opened the app | C1 alone; C2 if it can be tied to a person | **[unverified]**: provider logs, retention and region not checked. The repo has no analytics or logging code |
| B2 | Response headers set by `vercel.json` | `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `Permissions-Policy` (geolocation, microphone, camera off). **No Content-Security-Policy** (T1.16 is open) | C0 | **[verified]** |
| B3 | Third parties | No third-party script, font, image, analytics or CDN reference in `index.html` or `sw.js` | n/a | **[verified]** |

The Help privacy topic says the app "has no server". That is true of what the app stores, but the page itself is served by one (B1).

---

## 6. Inventory C: the draft backend (design only, nothing deployed)

From `backend/db/migrations/0001` to `0003` **[verified]**. Tests run against an in-process PostgreSQL (PGlite). There is no HTTP layer, no sign-in, no client.

| ID | Table and fields | Class | Notes |
|---|---|---|---|
| C1 | `app.tenants`: id, slug, name, status, created time | C1 | An organisation name |
| C2 | `app.users`: id, `auth_issuer`, `auth_subject`, kind (person or service), status, created time | **C2** | A stable pseudonymous identifier from the identity provider. **No name, no email, no profile data is stored yet** (good minimisation). What the provider puts in the token (API-03) decides whether that stays true |
| C3 | `app.memberships`: tenant, user, role, status | C2 | Who may do what in which tenant |
| C4 | `app.groups` and `app.group_members`: group kind (class or group), name, who belongs | C2 | A class name plus a member list identifies who is in the class |
| C5 | `app.events` (append-only): event id, membership (the learner, set by the server), device id, device sequence, event type, **course id**, package hash, item id, outcome, mode, client time `occurred_at`, server time `received_at`, schema version | **C2** | Learning behaviour tied to a person. Allowed keys are an allow-list; `tenant_id`, `learner_id`, `membership_id`, `user_id` and `role` sent by a client are rejected. **No answer text, no course content, no names** can be sent through `app.ingest_events` |
| C6 | `app.schema_migrations` | C1 | Versions only |
| C7 | The managed database's own backups and logs | C2 | **[unverified]**: provider, region, retention (ADR-0001 says region is chosen later) |

**Deletion in the draft schema:** every foreign key from events and memberships is `on delete restrict`, and `app.events` is insert-only with no update or delete **[verified]**.
Together that meant a learner's events could not be deleted by the request role. Since API-11 (migration `0005_retention`, merged 22 Dec) a separate role `app_retention`, meant for a scheduled job and an operator-run erasure and never for an HTTP request, can delete a learner's events and group links, mark the membership `erased` and scrub the identity link; each tenant may set a retention of 30 to 3650 days. Not built: the scheduler, the operator or HTTP path, exports, derived reporting rows, and backup expiry, which is a hosting rule. Data already in a backup file is not touched (finding F1).

---

## 7. What must never be synced by default

Collected from the owner's decisions in `docs/METRICS.md` 7, `docs/EVALUATION.md` 7.3 and `docs/PILOT-EXPORT.md` 6 **[reported]**, and the blueprint's data-minimisation principle.

| Never sent, unless a specific contract and consent say so | Today |
|---|---|
| Course text, question text, answers, diagnostic keys, explanations | Nothing is sent at all **[verified]**. Server allow-list has no field for them **[verified]** |
| Profile names, emails, free text | Not sent. `app.users` holds none |
| Hidden or private courses, **including their course ids**, their salts and hashes, and which profile unlocked them | Not sent. Rules still to build and test in the client (RT-04) and the embed wiring (finding F4, F5) |
| Exact timestamps to a central analytics service (use the local date) | The server stores the client's exact time for ordering (finding F5). The rule is written for analytics; the owner must say whether it also covers institutional sync |
| Reports for a group of fewer than 5 learners | Not built. Provisional number (owner, 13 Nov) |
| Raw per-answer correctness or raw event logs in class files (v1) | Not built |

---

## 8. Retention, deletion and consent: proposals

These are **proposals for the owner and counsel to accept or change**. Nothing here is a commitment to a customer.

### 8.1 Retention

| Data | Proposal | Status |
|---|---|---|
| Device data (A1 to A10) | Kept until the learner clears it. The app offers reset and remove per course, no "erase everything" button | Today. A "delete all my data on this device" button is not built |
| Downloaded files (A11) | Learner-managed. The screens say they are plain text; they should also say that downloads may be synced or copied by the device (finding F2) | Wording to update |
| Pilot results files (T6.7) | Delete raw files when the evaluation report is accepted; keep aggregates. Withdrawal: delete at once. The university may set another rule | `docs/EVALUATION.md` 7.5 **[reported, provisional]** |
| Server events and memberships (C2, C3, C5) | A per-tenant retention setting (blueprint API-11). Suggested default until counsel decides: the contract term plus 90 days, then delete or anonymise; provider backups expire within the provider's window, stated in the DPA | **Open**: no purge job, no setting, no number agreed |
| Hosting logs (B1) | Whatever the provider keeps; state it in the notice | **[unverified]** |

### 8.2 Deletion

| Case | What exists | What is missing |
|---|---|---|
| A learner on a device | Per-course reset and remove; clearing site data | One-step erase of everything; deleting or renaming a single profile (none exists) |
| A learner on the server | The erasure design in the database (API-11, migration `0005_retention`) | The scheduler and the operator or HTTP path that call it; derived rows, exports and backup expiry (`THREAT-MODEL-backend.md` DL-2, DL-3); the restore drill that ADR-0001 requires before real data (F1) |
| A tenant | Tenants are never deleted while data exists (owner confirmation pending, `claude_gitexpert 0004` section 4 point 5) | Export and offboarding (API-11) |

### 8.3 Notice and consent path

| Stage | Rule |
|---|---|
| Standalone, nothing leaves the device | No consent mechanism needed today. The notice is the Help privacy topic and the footer (section 11 checks them) |
| Pilot | Consent is collected by the pilot lead, **outside the app**, in writing, before the learner starts; the app does not know who the learner is; the learner is identified by a pilot code, and the table linking codes to people is C3 and held separately by the pilot lead (`EVALUATION.md` 7.2, 7.3). Minors: guardian consent as well, and local rules on minors |
| Before any sync for an institution | All of: the institution's lawful basis and notice to learners; a signed DPA with subprocessors listed; the deletion path (F1); the retention number (8.1); the privacy topic and footer rewritten in the **same patch** that first sends data; a decision on minors; a decision on location of data |
| Before any opt-in analytics (T6.3) | Explicit consent screen, anonymous random id, no content, batching, Do Not Track respected, a "What we collect" page, a switch that deletes the id (`EVALUATION.md` 7.4) **[reported]** |

**What the pilot consent wording must cover** (the wording itself is the pilot lead's open item): what is collected (the fields in `PILOT-EXPORT.md`); that it is a file the learner
sees and hands over; who receives it, and where it is stored; how long it is kept; that taking part is voluntary and has no effect on marks; how to withdraw and what happens to data
already handed over; that hidden courses are never in the file; who to contact (a role); extra steps for minors.

---

## 9. Findings

Severity is about the **future** when data syncs, unless the row says "today". Each cites where it came from. "Suggested owner" is a suggestion, not an assignment.

| # | Finding | Severity | Evidence | Suggested owner |
|---|---|---|---|---|
| F1 | **Learner deletion: a database design now exists (API-11, migration `0005_retention`, merged 22 Dec); no operator path, scheduler or HTTP route exists yet.** Originally: no learner-deletion path in the server design. Events are insert-only and every foreign key is `on delete restrict`, so a learner's events cannot be removed. The threat model expects a test that deletes a learner's events (DL-2) | **Medium** (before sync; was High) | `0003_events.up.sql` line 43 and line 26; `THREAT-MODEL-backend.md` DL-2 | API-11 design note (new card), security reviewer |
| F2 | **The Privacy help topic is out of date.** It describes a "progress backup file" only. Since T1.9b there is a **full backup** (courses with answers, hidden-course hashes, all profiles) and a **safety copy**; neither is mentioned. It does not say that downloads can be copied by the device or synced to a cloud drive, that the app asks the browser to keep storage (T1.10), or that the host sees page requests (B1). The Backup screen and its Help do say most of this, so the learner has the facts, but not in the topic named "Privacy" | Medium (today) | `index.html` help topic `privacy`; Backup screen text | A small follow-up card, for example "T1.14b privacy topic update"; wording below |
| F3 | **File names carry the profile name.** `progress-backup-<name>-<date>.json` and `progress-<name>-<date>.md` put a possibly real name into Downloads, cloud sync, email attachments and browser history. The full backup does not | Medium (today) | `index.html`, export handler (`pn=slug(...name)`) | Same follow-up card: neutral names, or a note on the screen |
| F4 | **Embed draft sends `course_id` to the parent page** in `navigation` and `progress-updated`. If that course is hidden or private, its id reaches the parent, which breaks the owner's rule that hidden course ids never leave the device. Not wired yet | Medium (before INT wiring) | `EMBED-PROTOCOL.md` section 3; `METRICS.md` 7 rule 3 | INT-03 follow-up; owner decision (already an open item in 0004) |
| F5 | **Two rules for time and course ids are not yet reconciled with the server.** The server accepts any `course_id` and stores the client's exact `occurred_at`. The privacy rules say hidden course ids never leave and central analytics get a local date only. Institutional sync and anonymous analytics are different flows, but the documents do not say so | Medium (before sync) | `0003_events.up.sql` lines 17, 22; `METRICS.md` 7 rules 3 and 4 | Owner decision; then RT-03/RT-04 client allow-list and a test |
| F6 | **`app.users` holds a stable identifier from the identity provider.** That is personal data in most regimes even without a name. It is minimal today. The owner decided on 21 Dec: the institution's own OIDC provider if it has one, otherwise **platform email sign-in for the pilot** (ADR-0001 decision 5). With email sign-in the sign-in service itself holds each learner's **email address**, outside `app.users`: that is C2, the service becomes a subprocessor, and it needs its own deletion and retention answer | Medium (before API-03) | `0001_tenant_membership.up.sql` `app.users`; ADR-0001 decision 5 | API-03 card: store nothing from the token except issuer and subject; list the sign-in service as a subprocessor |
| F7 | **Hidden courses are obscurity, not protection.** 53-bit non-cryptographic hash, `Math.random` salt, and the hash and the whole course are in every backup. Help says "not strong cryptography", which is accurate; the risk is that a customer reads "hidden" as "private" | Low to Medium (today) | `index.html` (`hash53`, hide handler) | Keep the Help wording; do not market it as privacy; revisit with RT-02 |
| F8 | **The footer and Help say all data stays on the device.** True today. It becomes false at the first sync. | Info, **gate** | `index.html` footer, `privacy` topic | Acceptance criterion for the first sync patch: footer and topic change in the same change |
| F9 | **Minors are possible and the product has no age handling.** Social features are deferred, but profile names, progress and backups of a minor are C2 handled as C3 by section 2, with no screen or file treating them differently | Medium (before a pilot with minors) | `EVALUATION.md` 7.1; blueprint "audience safety" | Owner and counsel |
| F10 | **No Content-Security-Policy.** Script injection into the page could read everything in A1 to A9. The repo has no third-party script, which lowers the chance but does not replace the header | Medium (today) | `vercel.json` (no CSP); T1.16 is claimed by another chat | T1.16 |
| F11 | **Full backups and safety copies contain answer keys.** **Decided by the owner on 21 Dec 2026: the full backup file may keep them, because it is a learner-held file; the sync design still excludes them** (ADR-0001 open decision 6, PR #45). Kept here as a classification fact: the file is C3 and the Backup screen already says it holds answers. The threat model's DL-4 still reads "open" and should be updated | Closed by decision; one wording fix | `docs/adr/ADR-0001-backend-and-hosting.md`; `THREAT-MODEL-backend.md` DL-4 | Whoever next edits the threat model |
| F12 | **Shared devices.** Profiles have no passwords; another person using the same browser profile can open any profile and read progress and, via developer tools, everything. Relevant for school computer labs | Medium (today, for shared devices) | `index.html` footer; Help privacy | Owner: state the assumption (one person per browser profile) in the pilot brief |

**Suggested wording for the Privacy topic (F2), for review, not applied:** add a section "Files you save": "A full backup and a safety copy hold everything on this device in plain text: every
profile, every course with its answers, and the scrambled form of the password of each hidden course. Your browser saves them in the Downloads folder, and your device may copy that
folder to a cloud drive or to other devices. Keep them somewhere safe and delete them when you no longer need them. Progress files and reports include the profile name in the file name."
And a sentence under "no server": "The website that delivers this page can see that an address opened it, as any website can. It does not receive your courses or progress."

---

## 10. Decisions for the owner and counsel

1. Controller and processor for each mode, jurisdiction, and data location for the first customer (section 3). Counsel.
2. Retention numbers and the deletion promise (section 8). Counsel and owner. Then API-11.
3. ~~Backup keys (F11)~~ decided on 21 Dec: the full backup may keep them.
4. Whether minors take part (F9), and who gives consent.
5. Whether the time and course-id rules (F5) apply to institutional sync or only to analytics.
6. Whether the footer and Privacy topic may be rewritten now (F2, F3) as a small card.
7. Who signs off this document: the owner, the security reviewer, counsel. Until then it is a draft.

---

## 11. What the app says to the learner today, against what it keeps

| Statement | Where | Check |
|---|---|---|
| "All data stays on this device." | Footer | **True today** [verified: no network calls]. Must change at first sync (F8) |
| "This app has no server and no accounts. Your courses and progress are saved in this browser, on this device, and are not sent anywhere." | Privacy topic | True for stored data. The page itself is served by a host (B1) |
| "Nothing is encrypted and profiles have no passwords." | Footer, Privacy | **True** |
| "The password check uses a simple hash, not strong cryptography." | Privacy | **True** (F7) |
| "A progress backup file is plain text too." | Privacy | **Outdated**: omits the full backup and safety copy (F2) |
| "There is no single erase-everything button in this version." | Privacy | **True** |
| Backup screen: the file holds all profiles, all courses including their answers, and hidden courses with their password hashes, and is plain text and not encrypted (paraphrase) | Backup screen | **True** |
| "Reset course ... History and achievements stay." | Privacy | True per METRICS 1.1. A reset also clears the saved last section (`lastPos`, T2.1) |

---

## 12. Keeping this document true

Update it in the **same pull request** as any change that: adds or renames a stored field (including backup fields), adds a file the app downloads, adds a network call or a
third-party resource, adds or changes a backend column, changes what an embed message carries, or changes the Privacy topic or footer. The PR description should say "DATA-CLASSIFICATION: updated"
or "not affected". A suggested later task (not part of STR-05): a unit test that lists the keys of the backup whitelist and the backend columns and fails when one is not named here.

## Addendum (RT-03b): study history on the device

The app now stores learner events (class C2) in the database `olib-events`, per profile, and in backup files. They stay on the device. There is no in-app deletion path for them yet (C2 asks for one); clearing the site data removes them.

RT-03c adds the in-app deletion path for this history (Backup screen, per profile). It does not reach backup files already saved.
