# ADR-0006: running code exercises and simulations (PKG-07c)

Status: **design accepted** (approval passed on by the owner, 2026-12-28, including all three recommendations). Built so far: steps 1 and 2 (PKG-07d), not yet reviewed as built. Step 4 (Python read view) is built (PKG-07e). Step 3 (JavaScript exercises) is not built.
Date: 2026-12-28.

## Context

Package activities of type `code` and `sim` carry code from the package. Today they show text only. The blueprint asks for a Web Worker with limits for JavaScript, a sandboxed frame with no same-origin access and a narrow message protocol for simulations, and Python later only if demand is shown.

## What was measured

Throw-away prototypes, headless Chromium 159 on Linux, local servers. **Not** Safari, Firefox, a real phone or the hosted site.

| Question | Result |
| --- | --- |
| Frame with `sandbox allow-scripts` and its own policy: read the app page, localStorage, IndexedDB, use fetch or load a remote image | all blocked |
| A worker created inside that frame: run code, use fetch, open IndexedDB, be stopped while looping | runs; fetch and IndexedDB blocked; stopped |
| The frame navigates itself to another origin, with the app page allowing `frame-src 'self'` | no request arrived |
| The frame navigates itself to a path on the app's own origin | **request arrived** |
| `RTCPeerConnection` inside the frame | **exists**; the policy used does not remove it |
| Frame busy for 4 seconds | the app page still answered (not expected to hold on every device) |
| Frame filled by the app itself (`srcdoc`, `blob:`) under an app policy that allows only hashed scripts | scripts did not run |
| Frame page by address, offline, saved only by a service worker | did not load |
| Frame page by address, offline, served with a one-year immutable cache header | loaded |
| The golden simulation loaded into the frame by message | ready, progress and result messages arrived |

## Decision (proposed)

1. **One static sandbox page**, served with its own policy: `sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'`. Never `allow-same-origin`, never any other sandbox permission.
2. **The app policy gains only `frame-src 'self'`.** It does not gain `unsafe-inline` or `unsafe-eval`.
3. **Code is sent in by message.** The app accepts messages only from that frame's window; the frame only from its parent. Both check shape, type and size. A simulation result is shown as practice and never stored.
4. **Simulations** run in the frame. **JavaScript exercises** run in a worker inside the frame, stopped after the activity's `timeout_ms` (at most 10 seconds) or by a Stop button.
5. **Nothing personal goes in**: only the activity's own data and the parameters. No profile, progress or name.
6. **The learner starts it** with a button saying that this runs code from the package. Closing, leaving the screen, or a second load of the frame removes it.
7. **Offline is best effort.** The page's file name carries a hash of its content and is cached as immutable. The app loads it once in a hidden frame at start. If it does not answer within 3 seconds, the text version is shown with a plain reason.
8. **Python is not run.** A `python` exercise shows the task, the starter text and the test descriptions, to do on the learner's own computer. The reference solution is not shown.

## Risks that remain

- **WebRTC** could send data out of a frame. Removing the constructor in the frame page is easy to get around. What can leak is the activity's data and what the learner types into the simulation, so the start button says not to type personal information. This is not a guarantee.
- **Found while building (PKG-07d):** when a frame page starts to leave for another site, Chromium opens a connection to that site before the policy refuses the request. In the tests no request and no bytes arrived, but the outside server saw the connection. A hostile page could therefore put a little data into a host name (seen by name lookups and by that server). Measured in headless Chromium on a local server only; host-name lookups were not measured. No policy setting used here stops it. Same treatment as WebRTC: trusted packages only, and the learner is told not to type personal information.
- Emulated touch on a phone profile missed its target inside a frame running in its own process. The touch test turns that separation off. A real phone has not been tried.
- A navigation to the app's own origin reaches the hosting logs. It can carry the same limited data.
- A simulation can draw anything inside its box, including a false message or login form. The box is visibly labelled as package content.
- A hard loop can freeze the tab where the browser does not give the frame its own process. Closing the tab recovers; saved data is not affected by design (to be tested).
- The package signature is not checked yet, so the publisher of this code is unknown.

## Other options

- A frame filled by the app: needs `unsafe-inline` on the app page. Rejected.
- A worker loaded by the app from its own origin: could open the learner's database. Rejected.
- A second domain for the sandbox, with its own service worker: dependable offline use, but a second deployment to run. Revisit if best effort is not enough.
- No code at all: simplest; simulations and exercises stay text.

## Build order and acceptance

1. **Sandbox page and headers.** Tests repeat the table above and fail if anything marked blocked succeeds. Check on a Vercel preview that the sandbox page gets only its own policy (the global rule sends `X-Frame-Options: DENY` and `frame-ancestors 'none'` and must exclude this path), and how `cleanUrls` changes its address.
2. **Simulations.** Golden sim completes by keyboard and touch; wrong-source, wrong-shape and oversized messages are ignored; leaving removes the frame; offline fallback tested.
3. **JavaScript exercises.** Needs a JavaScript example from the content skill: the golden one is Python. Pass, fail, error, loop and large output cases.
4. **Python read view.**

Rollback for each step: revert the commit and the headers. No stored data, no migration.

## Decisions needed

1. Accept the design, including the WebRTC risk? Recommended: yes, for packages the institution itself trusts, after PKG-11 review of the built page.
2. Is best-effort offline for simulations enough for the pilot? Recommended: yes.
3. Is it enough that Python exercises are read-only? Recommended: yes.
