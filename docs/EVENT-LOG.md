# Local learning event log (RT-03)

**Status:** pure logic in the CORE block of `index.html`, tested, **not wired**. Nothing creates, stores or sends an event yet. Tier: high (stored history, sync): owner and security reviewer before merge.

## Event
Exactly the fields `app.ingest_events` accepts (`backend/db/README.md`), so an event can be sent unchanged:
`event_id, device_id, device_sequence, event_type, course_id, occurred_at, schema_version` and, when they apply, `package_hash, item_id, outcome, mode`.
There is no field for answer text, question text, names or tenant. Absent optional fields are left out, not `null`.

- `event_id`: lower-case UUID, supplied by the caller. `occurred_at`: supplied by the caller, ISO with milliseconds. The functions read no clock and no random source.
- `item_id` for an activity part: `evItemId(activity, part)`. The course has its own field. This settles the draft key of CONTRACTS section 15 for events.

## Log
`{v:1, device, next, folded:{device: sequence}, rows, tail}`. `tail` holds whole events, `rows` holds totals of folded ones.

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

## Not covered
- **Reset and delete.** The server has no event type for them, so totals do not know about a course reset. Needs a decision, a migration and a schema version before sync.
- **Outbox, retry, batch limits** (500 events, 1 MiB): RT-04. **Storage** (`olib-v2`, key `[deviceId, seq]` in `STORAGE-V2.md`): RT-02. **Backup:** RT-05; until then nothing may store events for a learner.
- **Hidden and private courses** must never be sent (`DATA-CLASSIFICATION.md` section 7). The log does not filter them; RT-04 must, with a test, before the first send.
- **Exact time** (finding F5) is kept as the server contract asks. Owner decision still open.
- **Learner model (T3.2, `LEARNER-MODEL.md`)** is a separate, still proposed design with topic, score and confidence, which the server does not accept. This log does not replace it.

## Found while testing
- The server answers `invalid_event` (not the field's own reason) when a value fails to convert, for example a malformed UUID or month 13.
- A NUL character or half a surrogate pair in one event makes the server refuse the **whole batch**. The client refuses such an event.
- Course ids from a title are at most 60 characters, but an ownership copy adds `--` and the profile id, and a restored profile id may be up to 100. Such an id can pass the server's limit of 100; its events are refused (`invalid_course_id`). RT-04 should decide how to report it.

## Backup and rollback
Nothing is stored, so there is no migration. Rollback: revert the commits.
