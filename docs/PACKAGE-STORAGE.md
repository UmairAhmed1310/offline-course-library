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
- **Not in backups.** PKG-04b must add packages to backup and restore before any import screen is merged.
- The hash check finds accidental damage, not tampering: whoever can edit the database can edit the record too. The publisher signature is not checked here.
- Not stored: activity attempts (needs RT-03), which profile added a package.
- Tested in desktop Chromium only. Not Firefox, Safari or a phone; not real quota pressure; not two tabs.

## Migration and rollback
First version, nothing to migrate. Rollback: revert the commits. Old code never opens `olib-pkg`; since nothing calls `pkStore`, the database does not exist on any device. A later change of layout must raise the database version or the record `v`.
