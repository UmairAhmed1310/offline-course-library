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
For **every profile** on this device that has progress in the course: module progress, recap scores, the review schedule, the "seen" marks and the diagnostic result are cleared, and a new attempt starts. This is the same reset as the "Reset this course" button. Practice history and achievements are kept.

### Keep progress
Progress is kept for unchanged modules. These are cleared: modules that were removed; modules whose recap questions changed (their old score was earned on other questions); "seen" marks for removed or changed questions; and the learner's diagnostic result if the diagnostic changed. Practice history, achievements and the attempt number are kept.

### Safety copy
If the choice will change any progress record, a checkbox (ticked by default) prepares the same safety copy that "Replace everything" makes (`olib-safety-copy-….json`). It is made before anything is changed; if it cannot be made, nothing is changed and the preview says so. Unticking it skips the download. The app cannot see whether a download finished, so the preview says to check the Downloads folder.

### After the import
The Library screen shows a note saying what was done (reset or kept, how many profiles, the safety copy name) until it is dismissed. If the browser could not save the change, the note says so.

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
