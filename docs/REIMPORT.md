# Re-importing a course that is already in the library

Status: T1.6 (BASE-07), finding F-06. Code: `index.html` (helpers in the CORE block; preview and commit in the Import screen).

## The problem it fixes
Importing a course with the same ID replaced the course but kept all old progress. A learner could then see a module that no longer exists as done, or scores earned on questions that were since changed.

## What happens now
When the new file has the same course ID as one in the library, the preview compares the two versions and lists the changes in plain words: modules added, removed or renamed; modules whose text was edited; questions added, removed or changed; and a changed diagnostic test.

A question counts as changed if its text, its options, its type, its answer key, whether it is scored, or the module it belongs to changed. Its explanation and Bloom tag do not count. Questions are matched by their stable ID when the course has one (Library Data), otherwise by number.

| What changed | Choice asked? | Default |
|---|---|---|
| Nothing, or only module text, titles, or new modules | No. Progress is kept as it is | |
| Modules removed, questions unchanged | Yes | Keep |
| Any question added, removed or changed, or the diagnostic changed | Yes | **Reset** |

No choice is asked when no profile on the device has progress in the course.

### Reset progress for this course
For a **public** course, for **every profile** on this device that has progress in the course (a hidden course: the owner's profile only, see Ownership below): module progress, recap scores, the review schedule, the "seen" marks and the diagnostic result are cleared, and a new attempt starts. This is the same reset as the "Reset this course" button. Practice history and achievements are kept.

### Keep progress
Progress is kept for unchanged modules. These are cleared: modules that were removed; modules whose recap questions changed (their old score was earned on other questions); "seen" marks for removed or changed questions; and the learner's diagnostic result if the diagnostic changed. Practice history, achievements and the attempt number are kept.

### Safety copy
If the choice will change any progress record, a checkbox (ticked by default) prepares the same safety copy that "Replace everything" makes (`olib-safety-copy-….json`). It is made before anything is changed; if it cannot be made, nothing is changed and the preview says so. Unticking it skips the download. The app cannot see whether a download finished, so the preview says to check the Downloads folder.

### After the import
The Library screen shows a note saying what was done (reset or kept, how many profiles, the safety copy name) until it is dismissed. If the browser could not save the change, the note says so.

## Ownership (T1.6b)
Rule from the owner, 21 Dec 2026. A course belongs to the profile that uploaded it (`owner`). Only that profile can replace or reset it.
- **Another profile importing the same course ID never changes the owner's course.** It gets its own, separate course. Its ID is the original plus `--` and its profile ID, for example `bits-bytes-and-colour--p2` (a number is added if even that is taken, for example `--p2-2`). The preview says so in words.
- The next time that profile imports the same course, it updates its own copy (the normal re-import above).
- **Hidden course:** a profile that cannot see it is told only that the ID is "used by a course that is not yours", with no title and no owner. (The ID it shows is the one from the profile's own file, so this reveals that a hidden course with that ID exists on the device, nothing more.)
- **Reset scope:** public course: every profile with progress in the course. Hidden course: the owner's own progress only; other profiles that unlocked it are never reset, but modules that were removed or whose recap questions changed are cleared from their progress (the Keep rule). The preview tells the owner how many such profiles there are.
- The library list and the course page show **ID** and **Owner** (the profile's name). If the owner's profile is not on this device (for example after a restore), it says "unknown owner". The library search also matches the ID and the owner's name. Profiles have only a name today; an email or account identity belongs to API-03.
- No stored field was added. A derived ID is an ordinary course ID, and `owner` was already stored. Existing IDs never change.

### Roadmaps and own copies (T1.22c)
A roadmap step names a course ID. For the active profile it resolves, in this order, to: a course that profile owns with exactly that ID; one it owns with that alias; one it owns that is a copy made by the ownership rule (`<id>--<its profile ID>`, optionally with a number). Another profile's copy is never used. If the profile owns none of these, the lookup is the old one (exact ID, then alias, first visible course). A step that resolved to the profile's own copy says "your copy, ID …". Progress and the step's button use that copy. This also settles two copies that share a Library Data alias.

### Limits of the ownership rule
- Courses overwritten by a different profile before this change are not restored.
- Backup restore (Merge) is unchanged: a course ID that already exists is kept as it is.

## Not changed
The course owner, visibility and hidden-course password are kept as before. Roadmaps and category files, and backup files, are unchanged. No stored field, key or format was added: the helpers only edit the progress records that already exist.

## Limits
- Reset and Keep are all-or-nothing for this course; there is no per-module choice.
- Practice history is kept but is not marked as belonging to an older version of the course (that would need a new stored field, which belongs with T1.12).
- A course without stable question IDs is matched by question number, so renumbering counts as a change.
- Courses do not carry a version number in the library today, so the preview does not show "version 1.0 to 1.1".

## Rollback
Revert the commit. Progress that was already changed on a device can be restored from the safety copy with Backup > Restore > Replace everything.

## Not verified
Real-browser downloads and the native file chooser; the Playwright tests (run by CI first); a real phone. The preview, both choices and the library note were run in jsdom against the real page.
