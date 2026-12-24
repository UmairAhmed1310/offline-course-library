# Service worker: manual checks (T1.13a)

The unit tests (`test/unit/sw.test.js`) run `sw.js` against a fake cache, fake network and fake timers. They do not prove
anything about a real browser. Do these checks by hand on the hosted preview, in each browser you support, and record the
result below. Nothing here has been run yet.

Setup: open DevTools, Application, Service Workers and Cache Storage. Use a fresh browser profile for 1 to 3.

| # | Check | Expected | Chrome | Firefox | Safari (desktop) | Safari (iOS) | Android Chrome |
|---|---|---|---|---|---|---|---|
| 1 | Open the app online, wait 5 seconds | Worker "activated"; cache `olib-shell-v2` holds 4 entries (`/`, `/index.html`, manifest, icon); no `olib-shell-v1` | | | | | |
| 2 | Same session: go offline (airplane mode), reload | The app opens, courses and progress are there | | | | | |
| 3 | Brand new profile, offline, open the address | The "You are offline" page (not the browser's error page) | | | | | |
| 4 | Online again, open the address | The app opens (no sticky offline page) | | | | | |
| 5 | Throttle the network so answers take more than 4 seconds | The app opens from the saved copy after about 4 seconds | | | | | |
| 6 | Make the page answer 500 (request override or a broken preview) | The saved copy opens | | | | | |
| 7 | Create a cache named `x-test`, then trigger an update | `x-test` is still there afterwards | | | | | |
| 8 | Update flow: keep a tab open, deploy a changed version, return to the tab (or wait for the check) | The "A new version of the app is ready" notice appears once. "Later" hides it. "Reload now" saves, reloads, and the new version loads with all progress intact | | | | | |
| 9 | Start a quiz, type an answer without submitting, trigger an update | The notice appears; the page does not reload by itself; the answer stays until you choose "Reload now" | | | | | |
| 10 | Join a Wi-Fi that shows a sign-in page, open the app while connected to it, then go offline | The saved app still opens, not the sign-in page | | | | | |
| 11 | Open the app from a home-screen install (PWA) offline | Same as check 2 | | | | | |

Known limits (not fixed by T1.13a): the worker does not cache anything except the four shell files, so a future package or
media download needs its own cache design (PKG-04, RT-07). Browsers may delete site data without warning; the Backup screen
is the only protection. `vercel.json` is unchanged: `/sw.js` is already served with `max-age=0, must-revalidate`.

## Release notice (RT-07)
When the app comes back into view (at most once in 15 minutes, only while online) it requests `/?update-check`, which the worker leaves alone, and compares the page's app script with the one running. It shows the same notice as a worker update. A release that changes only styles or markup is not announced; it arrives at the next reload. Check by hand on the preview:

| # | Check | Expected | Result |
|---|---|---|---|
| 12 | Keep the app open, publish a release that changes app code only, switch away and back after 15 minutes | The notice appears once | |
| 13 | Same, with no release | No notice | |
| 14 | Same, offline | No notice, no error | |
