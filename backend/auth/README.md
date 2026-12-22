# Authentication baseline (API-03)

Status: **library code and tests only, not deployed, no HTTP routes.** Decision record: `docs/adr/ADR-0003-pilot-sign-in.md`.
No new dependency: only `node:crypto`. The tests need no network and use throwaway keys made on each run.

| File | Purpose |
|---|---|
| `jwt.js` | `verifyJwt(token, {jwks, issuer, audience, ...})`: RS256 and ES256 only; checks kid, signature, issuer, audience, exp, nbf, iat, lifetime, subject |
| `oidc.js` | PKCE (S256), state and nonce, exact redirect-URI check, authorization URL, callback validation |
| `identity.js` | `resolveUser`, `authenticate`: token to `app.users` through the `app_identity` role, no auto-linking, no email stored |

## How a request is authenticated (server side)

1. `authenticate(token, {verify, run, allowedIssuers})`: verifies the token, then finds or creates the `app.users` row (`run` is bound to a connection acting as `app_identity`).
2. The API then starts the request on a **separate** connection acting as `app_request`: `select app.begin_request(<userId>, <tenant the user chose>)`. It fails unless the user has an active membership there. Nothing inside the token chooses the tenant or the role.
3. Use two connection pools (identity and request), so that code running as `app_request` can never switch to `app_identity`. Do not grant both roles to one login role.

## Rules enforced and tested

- "none" and every HMAC algorithm are refused (so a public key cannot be used as a secret); a key type that does not match the header algorithm is refused; a private key inside a key set is refused.
- Tokens older than one hour of lifetime are refused (`maxLifetimeSec`), with 30 s of clock leeway.
- Error messages are short codes and never include the token.
- Redirect URIs: exact string match, https only (http only for localhost when explicitly allowed), no fragment; prefix and look-alike hosts fail.
- A callback with a token in the URL, repeated parameters, a wrong or missing state, or a provider error is refused.

## Not done (see ADR-0003 section 5)

Key-set download and cache, HTTP routes, cookies and CSRF, invitations for people who have not signed in yet, sign-in rate limits (API-10), MFA, SAML. Verified only against synthetic keys and PGlite: nothing has been run against the real platform. Before the pilot: confirm asymmetric signing keys and the email-verified claim on the real project.
