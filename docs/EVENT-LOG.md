# Local learning event log and outbox (RT-03, RT-04)

**Status:** pure logic in the CORE block of `index.html`, tested, **not wired**. Nothing creates, stores or sends an event yet. Tier: high (stored history, sync): owner and security reviewer before merge.

## Event
Exactly the fields `app.ingest_events` accepts (`backend/db/README.md`), so an event can be sent unchanged:
`event_id, device_id, device_sequence, event_type, course_id, occurred_at, schema_version` and, when they apply, `package_hash, item_id, outcome, mode`.
There is no field for answer text, question text, names or tenant. Absent optional fields are left out, not `null`.

- `event_id`: lower-case UUID, supplied by the caller. `occurred_at`: supplied by the caller, ISO with milliseconds. The functions read no clock and no random source.
- `item_id` for an activity part: `evItemId(activity, part)`. The course has its own field. This settles the draft key of CONTRACTS section 15 for events.

## Log
`{v:1, device, next, folded:{device: sequence}, rows, tail, send}`. `tail` holds whole events, `rows` holds totals of folded ones.

| Function | Does |
|---|---|
| `evLogNew(device)` | empty log. The device id is random, one per installation, and **never restored from a backup** |
| `evAppend(log, input, id, now)` | adds an event of this device with the next number. Returns `{log, ev, err}` |
| `evMerge(log, events, now)` | adds events from elsewhere; counts `added, duplicate, conflict, folded, invalid` |
| `evRekey(log, device)` | new device id after a restore, so old numbers are not used twice |
| `evProject(log)` | one row per course, event type, item, package hash and mode: count, outcome counts, first and last |
| `evCompact(log, opts)` | folds the oldest events into `rows`; totals stay exactly the same |

`evProject` and `evCompact` expect a log these functions built. Checking a log read from storage is RT-02/RT-05 work.

## Rules
- **Order:** `first` and `last` are chosen by `occurred_at`, then device id, then sequence, so arrival order does not matter. A wrong device clock can therefore pick the wrong "last". Counts are not affected.
- **No "highest score wins":** counts and first and last are kept. A new package version or another mode is a separate row.
- **Compaction** (`keep`, default 2000 newest events left whole):
  - folds nothing unless the event id is in `settled` (sync has finished with it) or `noSync: true`;
  - folds only an unbroken run of sequence numbers per device, so "at or below the mark" means "already counted";
  - what is lost: the separate events (time of each answer, event ids).
- A repeat of a folded event is reported as `folded` and not counted. A *different* event with a folded number is reported the same way, because the two can no longer be told apart. A broken producer that reuses a folded event id under a new number would be counted twice.

## Outbox (RT-04)

`box = {v:1, account, done, fails, until}`, kept beside the log. An event with no entry in `done` is pending. Nothing is marked "in flight", so a reload or a lost answer sends it again and the server counts it once.

| State | Meaning |
|---|---|
| pending | will be sent |
| held | its course is not on the shareable list: saved on this device only |
| synced | the server answered `accepted` or `duplicate` |
| attention | the server rejected it (reason kept), or it is not a valid event |
| dismissed | a rejected event the learner has seen |

| Function | Does |
|---|---|
| `obNew(account)` | one outbox per log and signed-in account; `account` is an opaque key, not a name or email |
| `obShareable(courses)` | ids of courses that may leave the device: `vis` absent or `public` |
| `obBatch(box, log, {account, courses, now})` | at most 500 events and about 1 MB, in log order; `why` says why nothing is sent |
| `obResult(box, sent, response, now)` | applies per-event results; an answer that settles nothing counts as a failure |
| `obFail(box, now)` | waits 5 s, doubling to 1 hour |
| `obRetry`, `obDismiss` | only for rejected events |
| `obSettled(box)`, `obPrune(box, log)` | what `evCompact` may fold; forget folded entries |
| `obStatus(box, log, courses)` | counts per state |

- **Fails closed:** without the list of shareable courses nothing is sent. Another account gets nothing.
- **Hidden history stays (owner decision):** `evAppend` marks an event for sending only when `share` is exactly `true`, that is, the course was not private at that moment. The mark is kept in `log.send` and is never added later. An unmarked event is held for good, also after the course is made public; `evCompact` may fold it without waiting. Restore must pass the old log's `send` to `evMerge`, else everything restored stays local.
- **Limit:** events folded with `noSync` before an account was connected can never be sent.
- **For RT-05:** the account is bound to the outbox, not to the log. A restore must not put one learner's log under another's account.
- Not here: the HTTP call, sign-in, sign-out, scheduling, random jitter, storage and screens.

## Not covered
- **Reset and delete.** The server has no event type for them, so totals do not know about a course reset. Needs a decision, a migration and a schema version before sync.
- **Storage** (`olib-v2`, key `[deviceId, seq]` in `STORAGE-V2.md`): RT-02. **Backup:** RT-05; until then nothing may store events for a learner.
- **Hidden and private courses** must never be sent (`DATA-CLASSIFICATION.md` section 7). The log keeps their events; the outbox below holds them back.
- **Exact time** (finding F5) is kept as the server contract asks. Owner decision still open.
- **Learner model (T3.2, `LEARNER-MODEL.md`)** is a separate, still proposed design with topic, score and confidence, which the server does not accept. This log does not replace it.

## Found while testing
- The server answers `invalid_event` (not the field's own reason) when a value fails to convert, for example a malformed UUID or month 13.
- A NUL character or half a surrogate pair in one event makes the server refuse the **whole batch**. The client refuses such an event.
- Course ids from a title are at most 60 characters, but an ownership copy adds `--` and the profile id, and a restored profile id may be up to 100. Such an id can pass the server's limit of 100; its events are refused (`invalid_course_id`). the outbox shows them as needing attention.

## Backup and rollback
Nothing is stored, so there is no migration. Rollback: revert the commits.

## Reading and restoring a saved log (RT-05a)

`evLogRead` checks a log from storage or a file. `evRestore` puts one back. Both are pure and nothing calls them yet.

Acceptance:
- A newer version, or totals that do not add up, refuse the whole log. A damaged, repeated or already-counted single event is dropped and counted.
- Replace, or restore onto nothing, takes a new device id. Merge keeps this device's id and never reuses a sequence number.
- Merge refuses (`totals_overlap`) when each side has folded events the other lacks, because adding the totals could count twice. Replace is then the only choice.
- History of one account is never added to, or filed under, another.
- Send marks (`log.send`, RT-04b) travel with the restored events. For an event already on the device, the device's own mark decides, so an edited file cannot make hidden history sendable. A log without marks sends nothing.
- The outbox is not restored: events are sent again and the server counts each id once. A dismissed rejection can show again.

Limits: an edited file can mark events that are not on this device as sendable (only courses that are shareable now are ever sent). Totals carry no checksum, so an edited file whose numbers still add up is accepted. A clash keeps one copy (the side with more folded history, else this device's) and counts it. History never tied to an account can be restored under any account.

### What backups should hold (proposed, not built)

- The app has several profiles and an event has no profile field, so there must be one log and one outbox **per profile**. RT-02 has to store them that way.
- Full backup: app state, each profile's log with its account id, and the saved packages as their own copy files (a backup file is capped at 50 million characters).
- Lite backup: app state and logs, with the names of the packages left out.
- Adding logs needs `olib-backup` schema 2, so that an older app refuses the file instead of silently losing the history.

## Storing the log on the device (RT-02a)

`evStore(indexedDB)` keeps one record per profile, `{v:1, account, log, box}`, in the database `olib-events`. **Nothing calls it yet.**

A separate database, not a new version of `olib-v2` (which STORAGE-V2.md section 4 reserved): upgrading `olib-v2` would stop a rolled-back app from opening the learner's data. The price: saving progress and adding its event are two transactions, so one can succeed without the other.

Acceptance:
- Every change reads and writes in one transaction, so two tabs lose nothing and reuse no sequence number.
- A damaged or newer record is reported and never written over.
- Before writing past a single unreadable event, the old record is copied to the `kept` store.
- A log tied to one account takes no events while another is signed in. An outbox of another account is dropped.
- `remove(profile)` and `removeAll()` delete logs and kept copies.

For whoever wires it in: use a profile id that is never reused; call `remove` when a profile is deleted and both after a "Replace everything" restore; record events only after backups can include them.

Limits: the whole record is rewritten for each event (not measured on phones). Old events are folded above 2,000 only if they are local-only or settled by sync, so a learner who never syncs shareable history grows without bound. Not encrypted.

## History in backups (RT-05b)

`olib-backup` schema 2 adds `history: {profileId: {account, log}}`. It is written only when a profile has history; otherwise the file is schema 1 as before. This replaces the "proposed, not built" note above for the logs; package copies are still separate files.

Acceptance:
- The full backup, both safety copies and the recovery screen handle history.
- A history that cannot be read on the device is left out and the screen says so. One in a file is left out with a note; courses and progress still restore.
- Merge adds missing events once. Replace removes the histories it can read (the safety copy holds them) and loads the file's. A record that cannot be read is never removed or written over.
- History of another account is not merged.

Limits: state is saved first and history second, so a failure between them leaves history behind (the screen names the profiles). Profiles are matched by id, as progress is. A backup file is capped at 50 million characters and large histories count towards it. The course re-import safety copy and the recovery screen have no browser test for history.

## Recording from the study screens (RT-03b)

This replaces the earlier "nothing calls it yet" for the store.

| Action | Event | Outcome, mode |
| --- | --- | --- |
| Recap test submitted | `assessment_completed`, module id | `correct` at 80% or more, else `incorrect`; `assessment` |
| Module passed for the first time | `lesson_completed`, module id | `completed` |
| Practice test submitted | `assessment_completed` | `completed`; `practice` |
| Diagnostic submitted | `assessment_completed`, `diagnostic` | `completed`; `assessment` |
| Flashcard review finished | `activity_completed`, module id | `completed`; `review` |

No answers or scores are stored in events. Package practice is not recorded (its screen says nothing is saved). No event is marked to be sent, so turning sync on later never uploads this history. A failure to record never stops studying, and that event is lost.

Limits: no screen shows or deletes history; a course reset or removal keeps it; only clearing the site data removes it. Events are written after progress, so closing the page in between loses them.

## Deleting study history (RT-03c)

This replaces "no screen shows or deletes history" above. The Backup screen lists profiles with history and deletes one profile's at a time, after a confirmation. The record and any kept copies of it are removed. Release RT-03b only together with this.

Limits: backup files and safety copies made earlier still hold the history, and restoring one brings it back. The entries themselves cannot be viewed, only counted. Anyone using this device can delete any profile's history (profiles are not password protected). Another open tab can add new history afterwards.
