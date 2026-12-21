# Storage persistence and the 7-day reminder

Status: T1.10 (BASE-06). Code: `index.html` (helpers in the CORE block; screen on the Backup page).

## What the app does
- **Reads, never asks, by itself.** At start-up and whenever the Backup screen opens, the app reads two things from the browser: whether it keeps this site's data (`persisted()`) and an estimate of usage and quota (`estimate()`). Reading never shows a prompt.
- **Asks only on a button press.** "Ask the browser to keep this data" calls `persist()`. Some browsers show a permission prompt for this, so it is never called at page load.
- **Shows the answer plainly:** already kept, granted, denied, not supported, or failed. None of these is called safe. Every message says a backup file is still needed.
- **Nothing new is stored.** The result is not saved in the app's data. It is read from the browser each time, so it is always the browser's current answer, and backups and restores are unchanged.

## The 7-day reminder
`backupNotice(last, prog, now, persistent)` already used 7 days when `persistent === false` and 14 otherwise. T1.10 passes the browser's answer as `persistent`:
| Browser answer | Reminder after |
|---|---|
| keeps the data (`true`) | 14 days |
| does not keep it (`false`) | 7 days |
| not known (missing or failed) | 14 days (as before this task) |
The other two rules (never backed up with 3 or more progress items; 10 or more new items) are unchanged.

## Limits
- Browsers decide persistence by their own rules (engagement, installed app, bookmarks). A "no" is common and not an error.
- Usage and quota are the browser's estimates; they can be rounded or padded, and are labelled as estimates.
- A granted request lowers the chance of automatic clearing. It does not protect against the learner clearing site data, a browser reset, or losing the device.

## Rollback
Revert the commit. No stored data, key or file format changed.

## Not verified
Real-browser answers to `persist()` on desktop and phone; Safari and Firefox prompts. The screen is tested against a fake storage manager (unit tests, jsdom run in the sandbox, and Playwright tests that CI runs first).
