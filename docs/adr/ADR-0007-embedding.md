# ADR-0007: Embedding the app in a customer's page

| | |
|---|---|
| **Status** | **Proposed.** Needs the owner and the security reviewer (embed, sign-in and security headers). Nothing in this record is built by it |
| **Date** | 30 December 2026 |
| **Task** | STR-04 (blueprint Phase 0). Covers the embed decision for INT-01 to INT-04 |
| **Decision owner** | The owner |
| **Base** | `main` at `ad553a7` |

## 1. Where things stand
Checked in the repository on 30 December 2026.

| Piece | State |
|---|---|
| Framing | `vercel.json` sends `frame-ancestors 'none'`: no site can embed the app |
| Launch code (INT-01) | Database and library only (`backend/auth/launch.js`). No route serves it and no session follows it |
| Parent-origin policy (INT-02) | `tools/frame-policy.mjs` and `docs/PARENT-ORIGIN-POLICY.md`. Nothing sends a per-tenant header |
| Messages (INT-03) | Validator and `docs/EMBED-PROTOCOL.md`. The app neither sends nor listens |

Nothing above has been tried with a real parent page in a browser.

## 2. Proposed decisions
1. **First integration surface: a secure iframe** (blueprint Level 1). An SDK or components come later.
2. **Closed by default.** Framing stays refused until a named tenant has a list of exact parent origins held server side. No wildcards.
3. **Identity comes only from a one-time launch code** checked on the server, sent in the URL fragment. A parent message never signs anyone in or grants a role.
4. **Messages use `olib-embed/1`** with an exact target origin. What the app reports to a parent is a hint, not an official result.
5. **No offline promise inside a third-party iframe.** A customer who needs reliable offline study gets a first-party subdomain (INT-04).
6. **Nested frames are not supported in the pilot** unless a named partner needs them.
7. **Header delivery:** for a first partner, static per-host rules, only after a preview deployment shows how the host combines them with the global rule. Move to a per-request header when the API is deployed. `vercel.json` is a gate file.

## 3. Options not taken
| Option | Why not now |
|---|---|
| Script or SDK embed in the parent page | The parent's scripts would share the page with learner data |
| Signed token in the URL query | Query strings reach logs and browser history |
| Allow any parent and rely on messages | Leaves clickjacking open |

## 4. Before embedding is switched on
- Security review of this record and the three INT documents.
- A route that issues and redeems launch codes, and a session after it.
- Browser tests: an allowed parent loads, any other is refused, on each supported browser.
- A stated result for storage inside a frame on each supported browser.

## 5. Rollback
Documents only. If embedding is later switched on, restoring `frame-ancestors 'none'` turns it off.
