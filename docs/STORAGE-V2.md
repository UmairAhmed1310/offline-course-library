# Storage v2: design note for T1.12b

| | |
|---|---|
| **Status** | **Proposed. No code.** Needs a decision on section 9 before T1.12b is built |
| **Date** | 21 December 2026 |
| **Task** | T1.12b (BASE-06, P0, high tier). First slice of RT-02. Follows T1.12a (source retention) |
| **Base** | `main` at `67da62b`. T1.12a (fields `src` and `pv` on courses) is delivered but not merged; this note does not depend on it being merged |
| **Gate files** | None for this note. The build will need one dev-only dependency in `package.json` (section 9, question 3) |

Evidence labels: **[code]** = read in `index.html` at `67da62b`; **[measured]** = I ran it on 21 Dec 2026 (Node 22, no browser); **[assumed]** = not checked; **[recheck]** = verify before relying on it.

## 1. What is stored today [code]

- One IndexedDB database `olib`, version 1, one object store `kv`, one key `s`. The value is the whole state `S`: `profiles, active, courses, prog, cats, roads, gone, unl, cfg, migEmptyPool2`.
- Every save writes **all of it**: `makeWriter(() => db.set(S))` puts the complete object (T1.11 serialises and coalesces the writes; it does not make them smaller). The page-hide flush does the same with one synchronous `put`.
- All the app code reads and changes the in-memory `S` directly (`S.prog[...]`, `S.courses`, `CP(cid)`) and then calls `save()`. [counted on `67da62b`] There are 21 `save()` call tokens (17 of them `await save()`) and 28 lines that read or change `S.prog` or `CP(...)`.
- The same `S` is what the backup builds from and what a restore replaces (T1.9).

## 2. Why change it

| Problem | Evidence |
|---|---|
| A progress click rewrites the whole library | [measured] A typical progress record is about 1.3 KB; the sample course is 3.0 KB parsed plus 2.5 KB source; a course at the 5 MB importer limit now stores about **10 MB** (parsed text plus `src`, T1.12a). Today one click puts all of that again |
| The value gets big enough to hurt | [measured, Node proxy only] copying a 20 MB object took about 36 ms (`structuredClone`) and serialising it about 67 ms. Browser and disk cost are **[unverified]**; mobile will be slower. Some browsers have had value-size limits **[recheck]** |
| One value cannot hold package assets or events | PKG-04 needs binary assets; RT-03 needs an append-only event log (API-07's `app.events` is the matching server side). Neither belongs inside one JSON blob |
| One value is all-or-nothing | One bad write or one corrupt byte endangers every course and every profile |
| Two tabs overwrite each other completely | Each tab writes its whole `S`, so the later write erases the other tab's changes |

Non-goals: encryption (blueprint 14.2: not claimed), changing the backup file (`olib-backup` schema 1 stays), server sync, lazy loading of courses, OPFS.

## 3. Principles

1. **The app code does not change.** `S` keeps its exact in-memory shape. Only the storage adapter (`db.get`, `db.set`, `db.flush`) changes. This is what keeps a 4,000-line app safe to migrate.
2. **Records are opaque JSON.** The adapter never lists fields. A new optional field (`src`, `pv`, T2.1's `lastPos`, T3.x's `lm`) needs no migration and no adapter change. A new top-level key of `S` lands in `core` automatically.
3. **The old data is never modified by the migration.** It is copied, verified, and kept.
4. **A failed upgrade must leave the user with their data and a clear message, never an empty app.**
5. **Refuse what we do not understand.** Data written by a newer schema is not opened for writing.

## 4. The layout

New database **`olib-v2`** (a new name, not a version bump of `olib`; section 7 explains why). Object stores:

| Store | Key | Value | Written when |
|---|---|---|---|
| `meta` | `'meta'` | `{schema:2, createdAt, from:{db:'olib',v:1,fingerprint,counts}, appVersion}` | at migration, last |
| `core` | `'core'` | every top-level key of `S` **except** `courses` and `prog` (profiles, active, cats, roads, gone, unl, cfg, migEmptyPool2, and any key added later), plus `order`: the course ids in library order | on any change to those keys |
| `courses` | course id | the whole course record, as stored today (including `src`, `pv`, owner, vis, salt, ph) | when that course changes: import, replace, visibility, remove, refresh |
| `progress` | `[profileId, courseId]` (an array key) | the whole progress record (`done, att, rec, seen, rv, dt, run, ach`, plus any later optional field) | when that record changes: most saves |

Reserved for later, added by an in-place version bump of `olib-v2` once we own every version: `assets` (PKG-04, content-addressed, `Blob` values), `events` (RT-03, key `[deviceId, seq]`). This note does not create them.

Assembly: `get()` reads all four stores and rebuilds the same `S` object. **All courses and all progress are loaded into memory at start, as today.** (Lazy loading is a later optimisation; it changes app code and is out of scope.)

**Hazard found while measuring [measured]:** a plain `{}` assignment of a key named `__proto__` replaces the object's prototype instead of creating a key, while `JSON.parse` does create one. Ids in a backup are any short string (`bkStr`), so the split and rejoin code must build the `prog` maps with `Object.defineProperty` (or `Object.create(null)` then copy back), and a test must use `__proto__`, `constructor` and `toString` as ids. (The same hazard exists in today's `S.prog[pid]??={}` for such ids; that is a separate, pre-existing issue and I do not fix it here.)

## 5. Writing

`db.set(S)` stays the T1.11 write function, so `makeWriter`, its coalescing, its timeout and `dirty` keep their meaning and their tests.

1. Split `S` into records (pure function `stSplit`).
2. Fingerprint each record: serialise it and hash it (the app already has `hash53`; a stronger hash is not needed for change detection). Compare with the map of fingerprints of what was last written or read (`last`: key to hash, **not** the strings, so memory does not double).
3. One IndexedDB transaction over the stores: `put` each changed record, `delete` each key that is in `last` but no longer in `S`. **One transaction, so a save is all-or-nothing.** On `complete`, update `last` and resolve `true`; on error or abort resolve `false` (quota errors land here, as now).
4. `flush()` (page hide) does steps 1 to 3 synchronously, which is possible because nothing in them awaits.

Cost: serialising all records on every save is the same CPU work as today's serialising of `S` for the copy, but the disk write shrinks from "everything" to "what changed" (about 1.3 KB for a typical click). **[unverified in a browser]**; the build task must measure it on a phone before claiming a gain. If serialising becomes the cost, courses (immutable after import apart from a few fields) can be fingerprinted by a cheap signature; I do **not** propose explicit dirty flags, because one forgotten flag at one of the 21 `save()` call sites silently loses data.

Deletions matter: a "Replace everything" restore, "Remove course" and course replacement must delete the old keys. The diff by key set covers all three, and a unit test per case is required.

Multi-tab: record-level last-writer-wins is better than today's whole-state overwrite, but two tabs can still disagree. Out of scope; a later `BroadcastChannel` "another tab changed your data, reload" is noted, not designed.

## 6. Migration `olib` (v1) to `olib-v2` (schema 2)

Runs at start-up, before the first render, only when `olib-v2` has no `meta` record.

1. Open `olib` **read-only** (a read transaction on `kv`, key `s`). If it does not exist or is empty, there is nothing to migrate: create `olib-v2` with `meta` and an empty state and go on. (Opening a missing database creates an empty one; the code must check `objectStoreNames` and must not create the `kv` store.)
2. Parse nothing new: take the stored object as is (`S1`).
3. Split `S1` into records and write them **all, with `meta` last, in one transaction** on `olib-v2`. `meta` records the counts (courses, profiles, progress records) and a fingerprint of `S1`. A transaction cannot half-finish, so there is no "building" state to repair.
4. **Verify by full comparison, not only counts:** after the transaction completes, read `olib-v2` back, rebuild the state, and require it to equal `S1` under a canonical serialisation (keys sorted, same array order). The plan asked for counts; equality is stronger and also catches a lost duplicate course id, a `null` entry, or a prototype-key problem.
5. Success: set `S` from the verified state and continue. **`olib` is left exactly as it was.**
6. Any failure (read error, quota exceeded, verification mismatch, unexpected exception): clear `olib-v2` (delete the database), keep `S1` in memory, and enter **read-only mode** (section 8). Never continue with an empty state.

Idempotent and safe to interrupt: killing the page at any point leaves `olib` untouched and either a complete verified `olib-v2` or none.

Boot afterwards (a `meta` exists): open `olib-v2`, check `meta.schema`. `2`: load. Greater than `2`: **refuse to write** and show "This data was saved by a newer version of the app. Update the app." (principle 5). Lower, or a `meta` that does not parse: treat as corrupt (section 8).

## 7. Why a new database name, and how rollback works

| Option | Upgrade of `olib` in place (version 2) | **New database `olib-v2` (proposed)** |
|---|---|---|
| Atomicity | Good: the upgrade transaction can abort | Good: one write transaction, verified afterwards |
| If the release is rolled back | **The old code calls `open('olib',1)` on a version-2 database and fails with a `VersionError`: the old app cannot open its own data.** Every user looks like they lost everything | The old code opens `olib` as before and finds the data as of the migration |
| An old tab is still open during the deploy | The upgrade is **blocked** until that tab closes (and the old code does not listen for `versionchange`), so the new app can hang at start | No blocking: different database |
| Cost | No duplicate data | The data exists twice until the old copy is removed |

**Rollback after a migration** (a bad release): the old code runs against `olib` and sees the state **as of the migration**; anything saved since lives only in `olib-v2`. So the rule for a rollback is: *make a backup in the new app first, revert, then restore that backup in the old app* (backups keep schema 1; `src` and `pv` are dropped by an old app, which loses only the source copy). This must be written in `docs/` and in the release note. This is the real limit of the design; I do not claim a free rollback.

**Old tab writing after the migration:** such an old tab (or a rolled-back one) keeps changing `olib`. On each start the new app compares a fingerprint of `olib`'s `s` with `meta.from.fingerprint`; if it differs it shows a notice on the Backup screen: "Data from an older copy of the app was found on this device. Merge it?", and the merge reuses T1.9's `restoreBackup` in merge mode on the old state. Not automatic; nothing is merged without a click, with the safety copy of T1.9b first.

**Removing the old copy:** never automatic in the first release. A later card (T1.12c) adds "Remove the old copy" to the Storage screen, offered only after a backup exists and the new storage has loaded on at least 3 starts. Until then the device holds the data twice; quota use is shown by T1.10's Storage screen.

**Future bumps** (`assets`, `events`) are in-place upgrades of `olib-v2` and repeat the rollback hazard above. Rule: each such card must state its rollback, and the adapter must close its connection on `versionchange` so another tab's upgrade is not blocked.

## 8. Failure modes

| Situation | Behaviour |
|---|---|
| IndexedDB unavailable or blocked (private mode, policy) | As today: memory only, the existing "Saving is unavailable here" line |
| Migration fails (quota, mismatch, exception) | **Read-only mode.** The app runs from the loaded old state, every `save()` returns false, a banner says: "Your data is safe in its old place, but this version cannot save it yet. Make a backup now." with the Backup button; no write to either database. Reload retries the migration |
| Quota exceeded on a normal save | The transaction aborts (nothing partial); `save()` is false; the existing banner appears (T1.11/T1.17) |
| `meta.schema` is newer | Read-only plus "update the app" |
| `meta` or a record is corrupt in `olib-v2` | Do **not** delete anything. Show "This device's data could not be read" with two actions: *Try the old copy* (re-run the migration into a fresh `olib-v2` after confirmation) and *Backup file* restore. Never silently start empty |
| The tab closes mid-save | The transaction is atomic; the T1.11 flush covers the usual case; the rest is as today |

## 9. Decisions needed

1. **New database name `olib-v2` with a copy migration (recommended)** versus an in-place version bump of `olib`. The bump is simpler but breaks rollback and old tabs (section 7).
2. **Old copy:** keep it, never delete it automatically; add a manual "Remove the old copy" later (recommended). Or delete it automatically after N successful starts.
3. **Dev dependency `fake-indexeddb`** (MIT) in `package.json`, so the adapter and the migration can be unit-tested in Node. `package.json` is a gate file, so this needs approval. Without it, the adapter can only be tested in the e2e job (a real browser), which is slower and has been flaky in some sandboxes (gitexpert 0006, section 3). I recommend yes, pinned to one exact version.
4. **Read-only mode on a failed migration (recommended)** versus continuing in memory with a warning. The first cannot lose anything after the warning; the second would let a learner work for an hour and lose it.
5. **Rollback rule:** accept "back up, revert, restore" as the documented rollback (section 7).

## 10. Build plan (each one reviewable change, high tier)

| Card | Content | Touches | Risk |
|---|---|---|---|
| **T1.12b-1** | Pure functions in CORE: `stSplit`, `stJoin`, canonical serialisation, `stDiff` (keys changed and deleted), `stFingerprint`. Unit tests, including random states, `__proto__`/`constructor`/`toString` ids, duplicate ids, `null` entries, 100 profiles and 2,000 courses (the backup limits) | `index.html` CORE, tests | Low: pure, not wired |
| **T1.12b-2** | The adapter `dbv2` with an injected IndexedDB factory, the migration, verification, the failure modes and the read-only flag. Tests with `fake-indexeddb`: empty, typical, large, hostile, interrupted (injected error at each step), schema newer, old tab changed `olib` | `index.html`, tests, `package.json` (gate) | High |
| **T1.12b-3** | Wire it in: boot sequence, banner, Storage screen lines (schema, old copy present and its size), the merge notice, e2e migration fixtures and a measured comparison of bytes written per click | `index.html`, `docs/`, e2e | High |
| **T1.12c** | "Remove the old copy" action | `index.html` | Medium |

Acceptance for the whole (from the plan): an old-state fixture migrates with no data change (verified by equality); re-parse still works (T1.12a); the old data can be recovered; migration fixtures for empty, typical and large states; a rollback test.

## 11. Interactions with other work

- **T1.12a** (`src`, `pv`) and **T2.1** (`lastPos`): optional fields inside opaque records; no change here (principle 2).
- **T1.6/T1.6b** (re-import, ownership): replace or add course records; the diff deletes and adds correctly.
- **T1.9 backups, T1.9b screens, T1.10 storage screen:** unchanged file format. T1.10's usage numbers will include both databases once `olib` still exists (the estimate is per origin), which the Storage screen text must explain.
- **PKG-04 / RT-02 / RT-03:** build on `olib-v2`; RT-02 should adopt this layout rather than design another.
- **Service worker (T1.13a):** unaffected; it caches the shell, not the data.
- **T1.16 (CSP hashes):** every change to the inline script changes the hashes; T1.12b-2 and -3 must be merged before the hashes are recomputed.

## 12. What I did not check

- Real browser behaviour: transaction limits and value-size limits in Safari and older WebViews, `indexedDB.databases()` support, behaviour with a second tab open **[unverified]**.
- Any timing in a browser; the Node figures above are a proxy for CPU only.
- That every place that changes `S` calls `save()` (I counted 21 `save()` calls, not the changes). The migration and diff do not depend on it (they diff whatever `S` holds when `save()` runs), but a site that forgets to call `save()` is already a bug today.
- The old data in a real user's browser (shape differences from older app versions): the verification step is there precisely because I cannot see it.

## 13. Card T1.12b-1 as built (23 December 2026)

`stSplit`, `stJoin`, `stCanon`, `stFingerprint` and `stDiff` are in the CORE block. Nothing calls them. Where they differ from or add to the sections above:

- **The core record is `{v, order, prog}`.** `v` holds the other top-level keys, so a key of `S` named `order` cannot collide.
- **Courses that cannot have their own record** (a repeated id, a `null` entry, no string id) are kept inside `order` as `{x: value}`. Keying them by id would have dropped them.
- **`prog` lists every profile**, so an empty progress map survives. A value that is not a map is kept inline.
- **`stJoin` throws** on a missing, repeated or left-over record. T1.12b-2 must treat that as the corrupt case of section 8.
- **The fingerprint uses `JSON.stringify`** (length plus `hash53`), not the canonical text. Equality checks use `stCanon`.

**Open risk for T1.12b-2 [measured, Node only, no browser]:** split plus diff of a state of about 1 / 11 / 52 million characters took about 3 / 31 / 186 ms. `structuredClone` of the same states, a proxy for what `put` costs today, took about 0.4 / 5 / 36 ms. So section 5's "same CPU work as today" does not hold. It must be measured on a phone before wiring; one option is to fingerprint course records only after an action that can change a course.

## 14. Card T1.12b-2 as built (23 December 2026)

`makeDbV2(idb, options)` sits between the `/*STORE2*/` markers. **Nothing calls it.** The owner accepted questions 1, 3 and 4 of section 9; questions 2 and 5 follow the recommended defaults.

`boot(initialState)` returns `{status, state, writable, ...}`:

| status | state | writable | Meaning |
|---|---|---|---|
| `fresh`, `migrated`, `loaded` | the data | yes | normal; `loaded` also gives `oldChanged` and `oldState` |
| `failed` | the old data, or `null` if it could not be read | no | **`null` is not "empty"**: the wiring must not show an empty library as if it were real |
| `corrupt` | `null` | no | nothing deleted; `retryFromOld()` only after the person confirms |
| `newer` | `null` | no | saved by a newer version |
| `unavailable` | `null` | no | no IndexedDB, or access refused |

Changes from sections 5 to 8:

- **The copy is verified inside its own transaction**, before it commits. A failure aborts it, so the new database is never deleted.
- **Another tab.** Each write leaves a token. If the token is not the one expected, the whole state is written (today's behaviour). Writing only changed records over another tab's write could leave a set that cannot be rebuilt, so section 5's "record-level last-writer-wins is better" was wrong.
- **The page-hide flush writes the whole state** and queues every request before it returns.
- **Records without a `meta` record are `corrupt`**, not a reason to migrate again over them.
- Restoring a backup over `corrupt` data is not provided yet; T1.12b-3 needs it.

**Measured in headless Chromium on a shared Linux sandbox** (median of 9 saves after one progress change; not a phone):

| State (characters) | CPU slowdown | today's `db.set` | `makeDbV2.set` | one-time migration |
|---|---|---|---|---|
| 1.1 million | none | 1 ms | 4 ms | 47 ms |
| 12 million | none | 11 ms | 38 ms | 216 ms |
| 1.1 million | 4x | 6 ms | 18 ms | 107 ms |
| 12 million | 4x | 53 ms | 183 ms | 918 ms |

**T1.12b-2 as first built was slower than today**, mostly from turning every record into text on each save. T1.12b-2b fixed it, below.

## 15. Card T1.12b-2b: finding changes without reading the text

This replaces "fingerprint each record" in section 5. The adapter keeps a snapshot of what is stored (`stSnap`): the objects and lists are copied, the strings are shared. `stSame` compares it with the record, so an unchanged string is recognised without being read. It is an exact comparison, so no action needs to say what it changed, and there is no hash collision to consider. The extra memory is the copied structure, not the course text (not measured). `stFingerprint` is now used only for the mark of `olib` in `meta`.

Measured the same way as above (median of 9 saves, one progress change, headless Chromium, not a phone):

| Characters, courses | CPU slowdown | today's `db.set` | `makeDbV2.set` | one-time migration |
|---|---|---|---|---|
| 1.3 million, 4 | none | 2 ms | 1 ms | 117 ms |
| 14 million, 4 | none | 25 ms | 1 ms | 280 ms |
| 1.8 million, 500 | none | 6 ms | 5 ms | 380 ms |
| 1.3 million, 4 | 4x | 10 ms | 6 ms | 159 ms |
| 14 million, 4 | 4x | 88 ms | 4 ms | 1400 ms |
| 1.8 million, 500 | 4x | 34 ms | 24 ms | 985 ms |

The page-hide flush still writes everything, as today. A phone has not been measured.

## 16. Card T1.12b-3 as built (24 December 2026)

**The app now starts from and saves to `olib-v2`.** The first start copies `olib` (section 6). `olib` is not written again. The old `db` object remains in the code, unused, until T1.12c.

| Start result | What the person sees |
|---|---|
| normal | the app, as before |
| copy failed | the old data, with "cannot save here yet" and a Make a backup button. A reload tries again |
| data could not be read (three tries) | "Your saved data could not be read" and Try again; no library is shown |
| damaged | "Use the old copy" or restore a full backup, each after a confirmation |
| saved by a newer version | a message only |
| no storage | memory only, as before |

- **Older copy changed** (an old tab, or a release that was rolled back): the Backup screen offers "Review and merge", which uses the normal restore preview, always downloads a safety copy first, and is not offered again for the same data.
- **The page-hide flush** cancels an unfinished save (it writes everything anyway) and commits at once. Without this, a reload during a save could lose the last change (seen in 1 of 8 browser runs).
- **One change to a module's progress** in a state of about 1 million characters wrote 98 characters; before, it wrote the whole state.
- **Deleting still leaves the old copy.** Courses and profiles deleted after the move stay in `olib` until it is removed (T1.12c). The Backup screen says so.

**Rolling back this release.** The older app reads `olib`, which holds the data as of the move. Before reverting: in the app, **Back up everything**. After reverting: restore that file. Changes made after the move are otherwise not visible to the older app (they stay in `olib-v2`, and are seen again if this release returns). This must be in the release note.
