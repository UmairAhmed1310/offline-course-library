# Runtime budgets and accessibility check (RT-09)

Measured 24 Dec 2026 on `main` `a59e2d1`: headless Chromium, 360 px wide, processor slowed 4 times, on a one-core test machine. This imitates a phone; **it is not a phone**.

| Measure | Result | Budget (`test/e2e/budgets.test.js`) |
| --- | --- | --- |
| First visit, 150 ms delay, 200 kB/s | 1.0 s | under 5 s |
| Bytes for the first view (compressed by the local server) | 77 kB | under 130 kB (raised from 110 kB to 120 kB on 27 December 2026 and to 130 kB on 29 December 2026 by the owner; PKG-07/08 measured 120,273 to 121,171 bytes in CI) |
| Repeat visit, same network | 0.45 s | under 3 s |
| Start with 100 copies of a small course | 0.9 s | not tested |
| Start with 500 copies (2.8 MB saved record) | 2.8 s | under 8 s |
| Script memory with 500 | 3.7 MB | under 25 MB |
| Offline start with 500 | 2.0 s | not tested |

Script memory is only the JavaScript heap, not the whole browser tab. The copies are of a very small course; real libraries with long modules will be slower.

## Accessibility
One automated scan with axe-core 4.10.2 (WCAG 2.0 to 2.2, A and AA), light and dark, 360 px: library, import, import report, help, export, backup, history, achievements, course "About" and first module. It found one rule: blocks that scroll sideways could not be reached by keyboard (Help). Fixed; wide tables are covered by the same code (`test/e2e/scroll-keyboard.test.js`). The tests also check for sideways page scrolling at 320 px, which found the library screen 31 px too wide (a help button pushed off the edge). Fixed.

axe is not in the repository (a new dependency needs the owner's approval), so the scan is **not** repeated automatically.

**Not covered:** quizzes and tests, locked and error states, screen readers (`QA-SCREEN-READER.md`), zoom to 200 per cent by hand, WebKit, Firefox, real phones. Automated checks find only part of the WCAG failures: this is not a conformance claim.
