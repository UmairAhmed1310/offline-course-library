# Parent-origin policy (INT-02)

**Status: draft v1, 22 Dec 2026. High tier (security): needs review by the owner and the security reviewer before it is called accepted.**
**Not wired.** `tools/frame-policy.mjs` builds and checks the policy and has unit tests. Nothing sends the header yet: that needs the owner's choice in section 6 and, for the dynamic option, INT-01 and the API. Nothing here has been run in a real browser or on a real deployment.

Blueprint source: Phase 6, INT-02 (P0): *per-tenant CSP `frame-ancestors` allowlist and negative cross-origin tests.* It builds on INT-03 (`docs/EMBED-PROTOCOL.md`), which says how the embedded app and its parent talk, and on T1.16 (`docs/SECURITY-HEADERS.md`, merged), which sends `frame-ancestors 'none'` and `X-Frame-Options: DENY` on every route.

## 1. What this decides

Which parent pages may put the app in an iframe, per tenant. Everyone else is refused by the browser, before the page runs. This is a defence against clickjacking and against an unknown site embedding a tenant's learning pages. It is **not** authentication: who the learner is still comes from the server (INT-01).

## 2. Facts this design relies on

Read on 22 Dec 2026 and **not tested by me in a browser**. Recheck before relying on them.

| Fact | Where it was read |
|---|---|
| The browser checks **every** ancestor of the frame. If any ancestor is not allowed, the load is cancelled. A page inside an allowed parent that sits inside another site is refused. | MDN, `Content-Security-Policy: frame-ancestors` |
| `frame-ancestors` does **not** fall back to `default-src`. A policy without it lets anyone embed the page. It is **not supported in a `<meta>` tag**: it must be an HTTP header. | MDN, same page; OWASP Clickjacking Defense Cheat Sheet |
| When a response carries several `Content-Security-Policy` headers, the browser enforces all of them, so the result is the **strictest**. A later, looser policy cannot relax an earlier one. A comma inside one header also splits it into separate policies. | content-security-policy.com, "Multiple CSP headers"; W3C CSP Embedded Enforcement draft |
| The CSP specification says `X-Frame-Options` must be ignored when an enforced `frame-ancestors` is present. Very old browsers (Chrome 40, Firefox 35) followed `X-Frame-Options` anyway. `X-Frame-Options` cannot list several origins. | OWASP Clickjacking Defense Cheat Sheet |
| Vercel's `vercel.json` header rules accept a `has` condition of type `host`, so a header can be scoped to one domain. | Vercel docs, "Response headers" |

## 3. The policy

1. **Default: nobody.** Every route sends `frame-ancestors 'none'` and `X-Frame-Options: DENY` (T1.16, one rule in `vercel.json` with no host condition, covering every path except the simulation sandbox page (PKG-07d, `frame-ancestors 'self'`); a test pins this). A tenant rule that lets a parent embed the app would also have to cover the sandbox frame, or simulations will not start there: not done. This does not change.
2. **A tenant's embeddable route sends one policy** that is the normal policy with its `frame-ancestors` replaced by that tenant's list. It must **not** be sent as a second header next to the global one: the strictest wins, so the global `'none'` would still block everything. `withFrameAncestors` does the replacement and keeps every other directive.
3. **`X-Frame-Options` is not sent on that route.** It cannot name several origins, so with `DENY` it would block old browsers, and modern browsers ignore it once `frame-ancestors` is enforced.
4. **An empty list means not embeddable** and gives the deny pair.
5. **Only the header form works.** A `<meta>` tag is ignored for this directive.

```json frame-example
{ "origins": ["https://Portal.example.edu:8443", "https://lms.example.edu:443"], "header": "frame-ancestors https://lms.example.edu https://portal.example.edu:8443" }
```

## 4. Which origins are accepted

Exactly the rules of INT-03 and DEP-01 (a test keeps the three equal): `https://host` or `https://host:port`, lower case after normalising, no path, query, fragment or user name, no wildcard, no IP address, no single-label host, no duplicates, at most 50. `http://localhost` and `http://127.0.0.1` only with `dev`. `buildFrameAncestors` turns the list into the value (sorted, so the output is stable; an empty list gives `'none'`) and refuses, by index and code and **without repeating the text it was given**: `'self'`, `'none'`, `*`, `https:` (scheme only), `data:`, `blob:`, a `;` or `,` or space or line break, `null`, and anything else that is not one exact origin.

Wildcards such as `*.example.org` are refused on purpose: they would let any subdomain, including one an attacker controls, embed the page. A test shows this with the model.

## 5. Nested frames

A parent that is allowed but sits inside a page that is not allowed is **refused** (every ancestor is checked). A partner who embeds the app inside their own LMS, which is inside a portal, must list both origins. This is a support question for the first partner, not a bug.

## 6. How the header reaches the browser (owner decision)

| Option | How | Cost | Status |
|---|---|---|---|
| A. Static rules | `vercelHeaderRules` makes one `vercel.json` rule per tenant domain, scoped by a `has` condition of type `host` | A redeploy for every change; `vercel.json` is a gate file | The `has` condition is documented. **Not verified:** how Vercel combines the global rule and a host rule for the same header, and whether the global rule can exclude hosts. The function returns `excludeHosts` for that. Check on a preview deployment before relying on it. |
| B. Dynamic | The API or an edge function sets the header per request from the tenant record | Needs the HTTP server (API-03 and later) and INT-01 | Not built |

Either way the value comes from `frameHeaders(origins, { baseCsp })`, where `baseCsp` is the global policy from T1.16. T1.16 pins the hashes of the page's inline scripts in that policy; replacing only `frame-ancestors` does not change them (a test runs the real `vercel.json` policy through `withFrameAncestors` and checks that every other directive, including the script hashes, is unchanged). When a page script changes, the hash in the global rule changes with it, and every generated tenant rule must be built again from the new global policy: generate them in the same step, never copy a policy by hand.

## 7. Negative tests

**Done here (policy level, with a model of the browser's check, `embedAllowed` for one policy and `embedAllowedAll` for several):** look-alike hosts (`lms.example.edu.evil.com`, `evillms.example.edu`, a subdomain, the parent domain), another port, `http` against `https`, `null` origins, an allowed parent inside a disallowed grandparent, header injection attempts, a wildcard list (to show the risk), a second header that cannot relax the first, a missing directive (to show why one is always sent), and a seeded run of random lists against random look-alikes.

**Not done (needs a real browser and a deployment):** an allowed page loads in a frame; another page is refused with a "Refused to frame" console message; the same for a nested frame; the response has no `X-Frame-Options` on the embed route and still has it elsewhere; the check on a Vercel preview. The model is my reading of the specification, not a browser.

## 8. Dependencies and open items

- **Tenant configuration (CFG-01):** the list of parent origins belongs in the tenant record. The field name and its limits are CFG-01's to define; this module takes the list as an argument and does not read the record.
- **INT-01 (launch code):** unchanged and still needed. A permitted parent is not a signed-in learner.
- **T1.16:** merged. A test compares the defaults in `tools/frame-policy.mjs` with `vercel.json`, and a second set of tests runs the real policy through the functions. If either side changes, the tests fail and say which.
- **Owner decisions:** option A or B; which route or host is the embed route; whether partners with nested frames are supported at the pilot.
- **Limits:** no `report-uri` or reporting, no per-route caching rules, no preview-domain policy. No security, privacy or compliance claim is made.

## 9. Tests

`test/unit/frame-policy.test.js` covers: origin rules equal to the embed protocol's; every refusal with the text never echoed; stable sorted output; replacing `frame-ancestors` in a full policy; the headers for an embed route and for a deny route; the vercel rules; the browser model against the MDN examples and look-alikes; several policies; a seeded random run; the example in this file; the real `vercel.json` policy; and that the module imports nothing.
