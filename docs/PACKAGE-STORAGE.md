# Package storage (PKG-04a)

Status: **built, not wired**. No screen calls it, so no learner data is created yet. High tier: needs the owner and the security reviewer.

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
First version, nothing to migrate. Rollback: revert the commits. Old code never opens `olib-pkg`; since nothing calls `pkStore`, the database does not exist on any device. A later change of layout must raise the database version or the record `v`.
