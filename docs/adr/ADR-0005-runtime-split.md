# ADR-0005: Splitting the runtime into separate files (RT-01)

Status: **Proposed.** Needs the owner and the security reviewer (it changes the service worker and the security policy file). Written 2026-12-28 by claude_dev_rt06, from `main` `b6a4988`. No code has been changed.

## Context

- `index.html` holds almost the whole app: one inline script of about 306,000 characters, plus a small one that registers the service worker.
- It already has layers in order: the pure `/*CORE*/` block (about 170,000 characters, including the activity registry), then adapters (saved packages, event log, app storage), then screens.
- Many developers edit this one file, so changes collide.
- 59 unit test files cut the CORE block out of `index.html`; several others cut single functions out by name. Browser tests call global functions and variables.
- `pk-worker.js` is a generated copy of part of that file.
- The app has no build step, and the policy's `script-src` already allows `'self'`.

## Decision

Split into **classic scripts** loaded in order: `core.js`, `store.js`, `ui.js`. Globals stay global. No bundler and no ES modules (tests and the worker rely on globals).

| File | Holds | Rule, checked by a test |
| --- | --- | --- |
| `core.js` | the CORE block and `pkSha` | loads alone, with no page and no storage |
| `store.js` | storage adapters | does not touch the page |
| `ui.js` | screens, handlers, start-up | the only file that does |

The activity registry stays in `core.js`. Splitting the on-screen renderers out of `ui.js` is left for later, while package views are still being added.

### Keeping the page and its scripts in step

This is the main risk. Today the service worker takes the page from the network first, saves it, and serves other files from its saved copy. With separate files that can pair a new page with old or missing code.

1. The page names each script with its content hash (`core.js?v=<hash>`) and an `integrity` attribute, so mixed versions fail instead of running.
2. A small tool writes those hashes into `index.html` and into the shell list in `sw.js`. A test fails if they are stale. This replaces today's habit of updating the inline script hash in `vercel.json`.
3. Every release therefore changes `sw.js`, and the page and scripts are saved together at install. The worker **stops saving the page during ordinary visits**.
4. Workers already on people's devices (version 4) still save any page containing `id="app"`, and could save the new page without its scripts. The new page writes its container as `id='app'`, which they do not match. The new worker checks for the new form.

Points 1, 3 and 4 are reasoning from the code, **not yet tested**. Step 2 must prove them in a browser before anything ships.

### The worker

`pk-worker.js` loads `core.js` with `importScripts`, and the generated copy and `tools/pk-worker.mjs` are removed. It keeps the version handshake with the page.

## Steps

Each step is its own change, and the app works after each.

1. **Tests only.** One helper returns the app's source, and every unit test uses it. Add a test that no top-level function name is declared twice (two silent overrides of this kind have already happened). `index.html` is not touched.
2. **`core.js`**, with the service worker changes, the hash tool and the worker change. Browser tests for: an update from the current release, the same with the install failing halfway, offline after an update, and rollback.
3. **`store.js`**.
4. **`ui.js`**.

Steps 2 to 4 need a short pause on other edits to `index.html`. Code is moved, not rewritten: a script compares the joined files with the old script, and only the listed changes may differ.

## Acceptance

- All unit and browser tests pass after each step, with no test weakened.
- The boundary rules in the table are tests.
- An existing user's courses, progress, history and saved packages are unchanged.
- The app opens offline after an update, and no update path leaves a blank page.
- The first view stays inside the download budget. A trial compression of the parts came to about 0.9 KB more than one file (about 111 KB of 120 KB).

## Rollback

Revert the step and give `sw.js` a **new** version number (not the old one), so devices replace their saved set. No stored data changes.

## Options not taken

- **One file, with marked sections and tests:** safest, and enough for boundaries, but developers keep colliding in one file.
- **Fixed file names, no hashes:** simpler, but can run a new page with old code.
- **ES modules or a bundler:** breaks the no-build rule or the global-based tests.

## Not covered

Not tried on Safari, Firefox or phones. Opening `index.html` straight from disk is not tested today or in this plan.
