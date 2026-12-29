# Switching off a bad service worker

Use this only when a released `sw.js` keeps the app from loading or keeps serving a broken version, and a normal fix
(correct `sw.js`, raise `VERSION`) is not ready or does not reach the affected browsers.

## Steps
1. On a branch, copy `tools/sw-kill.js` over `sw.js`. Change nothing else.
2. `test/unit/sw.test.js` will fail, because it describes the normal worker. That is expected for this emergency change.
   The owner decides whether to merge with that check red.
3. Deploy. `/sw.js` is served with `max-age=0, must-revalidate`, so browsers fetch the new file when they next check.
4. On its next online visit a browser installs the kill switch, which removes the `olib-shell-*` saved files and
   unregisters. Courses and progress are not touched. From the next page load the app comes from the network.
5. While this is deployed the app does **not** work offline. Say so to users.

## Restoring offline use
Restore the normal `sw.js` with a `VERSION` higher than the last released one, run the tests, and deploy.

## Limits
- A browser that does not come online keeps the old worker and saved files.
- An open tab may show "A new version of the app is ready". Reloading is safe.
- Checked automatically in Chromium only (`test/e2e/sw-kill.test.js`), not on the live site, Firefox, Safari or a phone.
