# Integration catalogue (INT-10)

Checked against main on 24 Dec 2026. **No partner integration is available today.** The live app refuses to be embedded (`frame-ancestors 'none'` in `vercel.json`), and no server or API is deployed.

Status words: **Library** = code and tests on main, nothing uses it. **Submitted** = awaiting merge. **Not built** = no code.

| Integration | Version | Status | What it can do | Needed before a partner can use it |
|---|---|---|---|---|
| Embed messages (`docs/EMBED-PROTOCOL.md`) | `olib-embed/1` draft | Library | Checks display and progress messages between app and parent page | Wiring into the app, launch code, parent-origin header |
| Allowed parent sites (`docs/PARENT-ORIGIN-POLICY.md`, `tools/frame-policy.mjs`) | draft v1 | Library | Builds the per-tenant `frame-ancestors` value | Hosting choice, a server that sends the header, browser tests |
| Sign-in (`backend/auth/README.md`) | OpenID Connect | Library | Token and callback checks | Server routes, sessions, provider setup |
| One-time launch code (INT-01) | 1 | Library | Single-use code for one learner | A server |
| Webhooks (INT-05) | `v1` signature | Library | Signs and verifies notifications | A sender, secret storage |
| Partner REST API and OpenAPI (INT-05) | none | Not built | Draft contract only (`docs/api/openapi.json`) | A server |
| LTI 1.3 (INT-06) | 1.3 intended | Not built | | A committed LMS partner |
| OneRoster (INT-07) | 1.2 intended | Not built | | A committed school-system partner |
| ERP connector (INT-08) | none | Not built | | A named ERP and its field list |
| SDK (INT-09) | none | Not built | | Stable iframe and API first |

## Maintenance
Nothing here has a support promise or a tested-browser list for embedding. Whoever merges or changes an integration updates its row in the same change.
