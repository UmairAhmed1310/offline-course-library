# Package storage (PKG-04a)

Status: **used by one screen (PKG-03c)**, reached only at the `#packages` address. Opening that screen creates the `olib-pkg` database. High tier: needs the owner and the security reviewer.

## What it does
`pkStore(indexedDB)` keeps a package that `pkOpen` has passed: `put`, `list`, `get`, `remove`. Nothing throws; a failure is `{ok:false, code}` with `NOT_VERIFIED`, `CONFLICT`, `NOT_FOUND`, `CORRUPT`, `QUOTA`, `NO_STORAGE` or `FAILED`.

## Layout: database `olib-pkg`, version 1
| Store | Key | Value |
|---|---|---|
| `packages` | `[cid, ver]` | `{v:1, cid, ver, title, language, audience, mode, at, signature, files:[{path, sha256, bytes}]}` |
| `files` | sha256 | the file bytes (`Uint8Array`) |

## Rules
- A release is immutable. The same course id and version with other content is refused (`CONFLICT`). Adding the identical release again changes nothing but rewrites its files, which repairs damage.
- Equal bytes are stored once. `remove` deletes only files no other record names. If any record is damaged, no file is deleted.
- Each call is one IndexedDB transaction.
- Every read checks the record shape and each file's size and sha256.

## Why a separate database
`docs/STORAGE-V2.md` expected package assets inside `olib-v2`, which is not built. A separate database touches no existing learner data and needs no migration. **This is a default taken by a developer chat; the owner or reviewer may overrule it** before anything is stored.

## Acceptance
Golden package round-trips byte for byte and survives a reload; conflict, shared files, damaged file, damaged record, failed write and no storage behave as above; `olib` is unchanged. Tests: `test/unit/package-store.test.js`, `test/e2e/package-store.test.js`.

## Limits
- **Not on the Backup screen.** See the backup copy below: an import screen must offer it in the same change.
- The hash check finds accidental damage, not tampering: whoever can edit the database can edit the record too. The publisher signature is not checked here.
- Not stored: activity attempts (needs RT-03), which profile added a package.
- Tested in desktop Chromium only. Not Firefox, Safari or a phone; not real quota pressure; not two tabs.

## Backup copy (PKG-04b)
`exportCopy(cid, ver)` gives one file per package version, format `olib-package-copy` schema 1: `{format, schema, record, blobs:{sha256: base64}}`. `restoreCopy(text)` checks every hash, runs the full package validator, then `put`. So a restored copy obeys the same rules as an import, including `CONFLICT`. Other codes: `NOT_A_COPY`, `NEWER`, `TOO_BIG` (over 140 million characters), `CORRUPT`, `INVALID`.

- `olib-backup` (the progress and course backup) is unchanged. It is capped at 50 million characters, and an older app would silently drop a new key.
- Not a ZIP: the ZIP reader refuses an archive holding an Office file near its end (`ZIP_EOCD_AMBIGUOUS`), a known defect to fix separately.
- Limits: the whole file is built and parsed in memory (a 100 MB package is about 134 million characters; not tried near that size or on a phone). Restore validates with today's rules, so a future stricter rule could refuse an old copy. "Replace everything" does not remove packages. The file is not signed or encrypted.

## Migration and rollback
First version, nothing to migrate. Rollback: revert the commits. Old code never opens `olib-pkg`; on a device where the `#packages` screen was opened the database stays, unused. Save copies of packages first. A later change of layout must raise the database version or the record `v`.

## The screen (PKG-03c)
Address `#packages`; there is no menu link while the screen is early and before the PKG-11 review. A picked file is checked with `pkOpen` and shown; only "Save to this device" stores it. Saved packages can be copied to a file, restored and removed (with a confirmation). Packages belong to the device, not to a profile.

Not done: studying a package's activities as part of its course, the signature check, folder import, and the security review that PKG-11 asks for before packages from third parties are used.

## Quiz practice (PKG-06a)
"Open" reads the saved files (hashes checked again) and lists the activities. `quiz`, `match`, `sort`, `categorize`, `chart`, `worksheet`, `label` and `sheet-check` are rendered and marked in the page; every other type shows the PKG-05b text version. The answer key is inside the package, so marking is practice only and proves nothing. A wrong answer does not reveal the right one; a short answer is shown with its model answer for the learner to compare. Nothing is stored. `match`, `sort` and `categorize` (PKG-06b) are answered with one list per item, so no dragging is needed; steps and match choices are listed alphabetically so the file order does not give the answer away, and a key that does not fit the activity marks nothing. `chart` shows its data as a table (bars only when every value is zero or more) and asks its questions; `worksheet` marks number fields, choices and typed words against the key (PKG-06c). `label` shows the package picture (as a `data:` image, so a script inside an SVG cannot run) with numbered parts; `sheet-check` marks typed results and offers the CSV template only when no cell starts like a formula (PKG-06d). Not done: the other renderers, events (RT-03 is not connected), images in questions, the course text of the package.

## Checking in a worker (RT-06)

The screen checks a picked package, and a saved copy being restored, in `pk-worker.js` (ADR-0002 decision 2: a same-origin worker file, no `blob:`). The file is a generated copy of the reader and validator in `index.html`: after changing that code run `node tools/pk-worker.mjs`, then update the script hash in `vercel.json`.

Acceptance:
- Same result and error codes as a check on the page.
- The page stays usable while the worker runs.
- Worker missing, broken, silent for 10 s or from another release: the page checks itself. Nothing has been handed over yet.
- Failure or more than 2 minutes after the job was handed over: an error is shown, nothing is stored, and the file is not retried on the page.
- Works offline once the service worker (version 3) has saved the file.

Limits: the two time limits are not measured on phones. There is no memory limit: a browser does not let a page set one. Saving, copying and reading back a stored package still run on the page. When the page falls back, it freezes during the check as before. Tested in Chromium only.

## Adding the course to the library (PKG-03e)
"Add course to library" on a saved package reads the stored files (hashes checked again), decodes `course.md` as a picked file would be, and opens the ordinary course import preview. Nothing is added until "Add to library". The result is an ordinary course: same ownership rule, same replace warnings and safety copy, kept in the normal backup with its source text.

Limits:
- Doing a package's activities counts for nothing.
- Adding an older version over a newer one shows the content differences but does not say it is older.
- Removing the package does not remove the course.
- The signature is not checked, and the text is not reviewed by the app.
- Tested in headless Chromium, desktop and phone size only. Not Firefox, Safari or a real phone.
- PKG-11 should include this path.

Rollback: revert with the `vercel.json` hash. Courses already added stay and keep working.

## Activities from the lesson (PKG-05c)
The reader replaces a module's `*Activities: …*` line with a button. It opens the named activities from the saved package with the same course ID (the version whose `course.md` equals the course's source, otherwise the newest, with a notice). Without a saved package it says so. Nothing is stored; no module gate changes.

Limits:
- Any package with the same course ID is accepted; the signature is not checked.
- A hand-imported `.md` file with the same line shows the button too.
- Exported PDF and Word documents and the `.md` file keep the line.
- The button is the one way from a lesson to the Course packages screen, and only appears for courses carrying the line.
- Tested in headless Chromium only.

## What to work on (PKG-09)
After the diagnostic of a course added from a package, a button lists the missed questions from the package's `diagnostic.json`, grouped by module (mapped through the course's module index), foundation items first. It is read on request from the saved package, found as for lesson activities. Nothing new is stored.

Limits:
- The list is only as good as the package's notes. The app does not review them, and the signature is not checked.
- Questions are matched by ID (`P1`, `P2`). A package whose lesson text differs may number them differently; the screen says that it differs.
- Entries for unknown modules are left out.
- Needs the package on this device; it is not part of the normal backup.
- The audience profile and spaced review do not use it.
- Tested in headless Chromium only.

