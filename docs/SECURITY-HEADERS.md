# Security headers (T1.16)

The hosted copy sends these headers for every page (`vercel.json`). They limit the damage if a script is ever injected
into the page, and stop other sites from framing the app. They are **not** a security review and do not make the app
"secure": the review of this change is pending (high tier: header file).

| Header | Value | Why |
|---|---|---|
| `Content-Security-Policy` | see below | Only the app's own two inline scripts and its own files may run. |
| `X-Frame-Options` | `DENY` | Old browsers: no framing by other sites. |
| `Cross-Origin-Opener-Policy` | `same-origin` | A page that opens this app cannot reach its window. |
| `X-Content-Type-Options` | `nosniff` | (existing) |
| `Referrer-Policy` | `no-referrer` | (existing) |
| `Permissions-Policy` | geolocation, microphone, camera off | (existing) |

## The policy, directive by directive

| Directive | Value | Why |
|---|---|---|
| `default-src` | `'none'` | Everything not listed below is refused. |
| `script-src` | `'self'` + 2 hashes | The page has two inline scripts (the app and the update notice). Each is allowed by its SHA-256 hash. No `'unsafe-inline'`, no `'unsafe-eval'`. |
| `style-src` | `'self' 'unsafe-inline'` | The page has an inline `<style>` and style attributes. Styles are a lower risk than scripts; moving them out is a later task. |
| `img-src` | `'self' data:` | The icon. |
| `connect-src` | `'self'` | The service worker fetches the app's own files. Nothing talks to another site. |
| `manifest-src`, `worker-src`, `font-src` | `'self'` | The web manifest, the service worker `/sw.js`. |
| `object-src`, `base-uri`, `form-action` | `'none'` | No plug-ins, no `<base>`, no form posts. |
| `frame-ancestors` | `'none'` | Nobody may frame the app. Partner embedding (INT-02) will need an allow-list later. |

Not added on purpose: `frame-src` and `worker-src blob:` (the sandbox for activities and a Blob worker are decided in
PKG-03b and PKG-06/07), any remote host, `report-uri` (there is no endpoint).

## When you edit an inline `<script>` in `index.html`

Its hash changes and the page would stop working on the hosted copy. `test/unit/security-headers.test.js` fails and prints
the new hashes: copy them into `script-src` in `vercel.json` (replace the old ones; the test wants exactly the current
hashes). The line endings must stay LF.

## Roll back

Revert the change, or delete the `Content-Security-Policy` header line in `vercel.json` and redeploy. Nothing else
depends on it. If the hosted page is blank after a deploy, this is the first thing to try.

## What was tested, and what was not

Tested: unit tests (hashes match the page, no `unsafe-inline`/`unsafe-eval` in scripts, lock-down directives, other
headers); in real Chrome (`test/e2e/csp.test.js`) the app runs under the exact headers of `vercel.json` with no
violation while importing, reading, taking a recap and a practice test, exporting, opening Backup, and registering the
service worker; an injected inline script and a remote script are blocked. The whole e2e suite also ran once against a
server that sends these headers.

**Not tested:** the real Vercel deployment (open a preview deployment and check the browser console for
"Refused to ..." messages before merging), the headers on `/sw.js` itself, offline use with these headers, Firefox,
Safari, phones, and whether Vercel adds Strict-Transport-Security on the production domain.

**Owner decision, 21 Dec 2026: script hashes, not `'unsafe-inline'`.** Any change to an inline `<script>` of `index.html` changes its sha256, so the `script-src` hashes in `vercel.json` (a gate file) must be updated in the same change. `test/unit/security-headers.test.js` fails until that is done. Compute the value the way the test does: sha256 of the exact text between `<script>` and `</script>`, base64.
