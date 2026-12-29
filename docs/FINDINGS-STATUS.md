# Findings F-01 to F-20: status on `main`

Checked at `main` cbb9531 (28 December 2026). `FINDINGS.md` records how each problem was first reproduced; this file
records where it stands now.

**Evidence:** `npm test` 1610 pass, 0 fail, 8 todo. Browser tests on desktop Chromium: 242 of 242. Some rows also rest
on reading the code. **Not checked:** the live site, other browsers, phones, screen readers by ear.

"Fixed" means the original problem no longer shows in this evidence. It does not mean it was retested by hand.

| ID | Problem | Status | Evidence | Still to check or do |
|----|---------|--------|----------|----------------------|
| F-01 | Roadmap % ignored missing courses | Fixed | unit: roadmap-count, roadmap-own-copy | |
| F-02 | Module with no scored questions unlocked the next | Fixed | code: `recOK` needs "Mark as done"; unit: migrate-empty-pool (copy of the rule) | Browser test `test/e2e/module-lock.test.js` covers the app's own rule |
| F-03 | Self-check questions never shown | Fixed | unit and browser: self-check | |
| F-04 | Diagnostic text leaked into lessons | Fixed | unit: diag-leak; browser: diagnostic-leak | |
| F-05 | Find redrew the whole page per key | Fixed | browser: app (focus, caret and scroll kept) | |
| F-06 | Re-import kept stale progress | Fixed | unit and browser: reimport | |
| F-07 | Recap ignored questions already seen | Fixed | unit: recap-variety | A module with few questions still repeats them |
| F-08 | Unanswered counted as wrong silently | Fixed | browser: app (asks first, keeps answers) | |
| F-09 | No full backup; storage can be evicted | Fixed, with a limit | backup tests; browser: storage-screen | A browser can still delete data; only a backup file protects it |
| F-10 | Writes not ordered or flushed; original file lost | Fixed | unit: writer, storage-split; browser: storage-wiring, course-source | Closing a tab or a phone app mid-save: hand check |
| F-11 | Service worker saved error pages | Fixed | unit: sw; browser: update-notice | Real devices: `QA-SERVICE-WORKER.md` |
| F-12 | Only one SVG icon, marked `any maskable` | Fixed (PR #102) | `manifest.webmanifest`, `index.html` | Installed icon not checked on a real device |
| F-13 | "Private" suggested protection | **Partial** | code: now "Hidden on this device", and the app says it is not encryption | By design, profiles have no sign-in and `hash53` is not cryptographic |
| F-14 | Every course labelled AI-generated | Fixed | unit and browser: provenance | |
| F-15 | No Content-Security-Policy | Fixed in configuration | unit: security-headers; browser: csp | Confirm the headers on the live site |
| F-16 | Errors not caught; no banner | Fixed | browser: import-errors | |
| F-17 | Dark-mode contrast | Fixed on tested screens | browser: a11y (light and dark) | Other screens; hand check |
| F-18 | Whole page announced; focus lost | Fixed | unit and browser: focus-live | Screen reader: `QA-SCREEN-READER.md` |
| F-19 | Help button too small and hover-only | Fixed | browser: app (help buttons 44 px, reached by keyboard) | |
| F-20 | Missing roles and skip link | Fixed | browser: semantics | |

Totals: 19 fixed (some with the limits above), 1 partial (F-13). Rows F-02 and F-12 updated at merge time (29 December 2026).
