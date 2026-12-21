# Focus and live regions: manual checks with a screen reader (T1.19)

The automated checks (unit tests, and `test/e2e/focus-live.test.js`) show that focus moves to the right element and that text
reaches the live region. They cannot show what a screen reader says, or whether it says it once. Do these checks by hand and
record the result. Nothing here has been run yet.

Pairs to test: NVDA + Firefox, NVDA + Chrome, JAWS + Chrome (if available), VoiceOver + Safari (macOS), VoiceOver + Safari (iOS),
TalkBack + Chrome (Android). Use the hosted preview, with a course imported.

| # | Do this | Expected | Result |
|---|---|---|---|
| 1 | Press a main navigation button (Import, Backup, Export, Help, Library) | The new screen's name is spoken (its heading), once. The whole page is not read out | |
| 2 | Library: type in the search box | Typing is not interrupted; the list changing is not read out as a whole page | |
| 3 | Open a course | The course title is spoken as a heading (level 2) | |
| 4 | In a course, switch between Read, Practice test, History | Focus is not thrown to the title; nothing re-reads the whole page. Note where focus lands after pressing a tab button | |
| 5 | Start a practice test, submit it | After submit, "Score: x / y" is spoken as a heading | |
| 6 | Backup screen: "Back up everything" | One short sentence is spoken ("Backup file ... prepared ...") | |
| 7 | Backup screen: choose a file that is not a backup | "Check result for ...: ... Nothing was changed on this device." is spoken once | |
| 8 | Backup screen: choose a valid backup, then Merge | "Check result ... the backup can be restored ..." then, after the button, "Restore finished. ..." | |
| 9 | Import screen: choose a course file | "Check result for ...: ready to import" (or the number of problems) is spoken | |
| 9b | Backup screen, Storage section: press "Ask the browser to keep this data" | The answer sentence is spoken once | |
| 10 | Turn the browser's storage off (private window that blocks it) and change anything | The footer message "Saving is unavailable here ..." is spoken | |
| 11 | Press the skip link | Focus goes to the main area (unchanged from T1.21) | |
| 12 | Keyboard only (no screen reader): press each nav button | The focus ring is visible on the new heading, and Tab continues from there | |

Known limits (not fixed by T1.19):
- When a button that causes a redraw is itself replaced (for example the course tabs, or a module button), keyboard focus goes back
  to the page. Restoring focus to the same control is a separate change.
- Messages the app shows elsewhere than the ones listed above are not announced yet. Any code can call `say("text")` to
  announce a short message once.
- The Help topic opened from an info button keeps its scroll position (focus moves without scrolling).
