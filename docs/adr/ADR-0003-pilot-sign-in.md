# ADR-0003: Sign-in for the pilot (email, via the hosting platform)

| | |
|---|---|
| **Status** | **Accepted for the pilot only**, on the owner's instruction of 21 Dec 2026: use email sign-in if it is an industry standard. See section 2 for my answer to that condition. Not a signed review |
| **Date** | 21 December 2026 |
| **Task** | API-03 (blueprint Phase 4). Follows ADR-0001 open decision 5 |
| **Decision owner** | The owner |
| **Base** | `main` at `a27ce85` |

Evidence labels: **[doc]** = stated on the vendor page named in section 7, read 21 Dec 2026; **[assumed]** = not checked; **[recheck]** = verify before relying on it.

## 1. Context

ADR-0001 left "first identity provider" open, with a default: the institution's own OIDC provider if it has one, otherwise platform email sign-in for the pilot. The owner chose email sign-in for the pilot if it is an industry standard. The pilot runs on free plans (ADR-0001 section 4A).

## 2. Is email sign-in an industry standard? (honest answer)

- **For a pilot or a small organisation: yes, it is common and acceptable.** Email with a one-time code, a magic link or a password is the usual default of hosted auth services, and the platform we chose supports all three [doc].
- **For institutions at scale: no.** Schools, colleges and companies generally expect their own single sign-on (OIDC, sometimes SAML) so that they control accounts. The blueprint already says SAML only when a customer requires it. So email sign-in is the pilot's door, not the end state.
- **Decision:** use email sign-in for the pilot; keep the server side provider-agnostic so a customer's OIDC provider can be added later without rewriting it. SAML needs a paid plan [doc, ADR-0001 4.2] and is out of scope.

## 3. Options

| | A. Email + password | **B. Email + one-time code (recommended)** | C. Magic link | D. Institution OIDC |
|---|---|---|---|---|
| Passwords to store, reset, leak | Yes (provider holds them) | No | No | No |
| Works if the email is opened on another device | Yes | **Yes** (learner types the code) | **No** with PKCE: the link opens only in the browser that asked [doc] | Yes |
| Mail scanners can consume the link | n/a | No | Yes, a known failure [doc, vendor blog] | n/a |
| Needs outgoing email | Confirmation and reset mails | Every sign-in | Every sign-in | No |
| Fit for the pilot | OK | **Best fit** | Risky on shared school devices | Only if the customer has one |

I recommend **B**. Password-based sign-in (A) is an acceptable fallback if the email service proves unreliable.

## 3. Constraints found [doc] [recheck]

1. **The platform's built-in email sender is not usable for a pilot.** It is "not meant for production", has "significant rate-limits", no delivery guarantee, and sends only to addresses already on the project's team. Real learners need **custom SMTP**, which needs a sending domain and an email service. With custom SMTP the default limit is 30 new users per hour, adjustable.
2. **Cost:** a domain and an email service are needed even on free plans. A free email-service tier may exist; I have not verified any. This is an owner decision.
3. Defaults: a user may request a link or code once every 60 seconds; links expire after 1 hour. Email sign-in creates the account on first use unless sign-up is switched off.
4. **Token signing [recheck]:** our verifier accepts only asymmetric signatures (RS256, ES256) from a published key set. A project that still signs with a shared secret (HS256) will not work; asymmetric signing keys must be enabled and checked on the real project before the pilot.
5. **Claim names [recheck]:** where the platform puts the email-verified flag in its tokens is unverified. The code refuses an identity only when `email_verified` is explicitly `false`.

## 4. Decision (what API-03 builds)

- `backend/auth/jwt.js`: verifies a token against a published key set: algorithm allow-list (RS256, ES256; "none" and all HMAC refused), key id, signature, issuer, audience, expiry, not-before, issued-at, maximum lifetime (default 1 hour), subject. Fails closed with a short code; error text never contains the token.
- `backend/auth/oidc.js`: helpers for an authorization-code flow with PKCE (S256), state, nonce, exact redirect-URI matching (https only), callback checks (tokens in the URL, repeated parameters, provider errors). For a later institution sign-in; the platform's own library does this step for email sign-in.
- `backend/auth/identity.js`: maps a verified token to `app.users` through the `app_identity` role, race-safe; **no automatic account linking** (same subject from another issuer is another user); issuer allow-list; disabled users refused; **no email or name stored**.
- Tenant: the user **chooses** a tenant; `app.begin_request` (API-04) accepts it only with an active membership. A tenant or role named inside a token is never used.
- **Sessions and sign-out:** the platform owns sessions and refresh. Our API checks the access token on every request. Sign-out means the client discards its tokens and asks the platform to revoke the refresh token. Our server cannot cancel an access token before it expires, but removing a membership or disabling a user takes effect on the next request, and tokens are capped at one hour.
- **Recovery:** with one-time codes there is no password to recover; losing the mailbox is recovered by the institution's admin adding a new sign-in identity (a manual, audited step, API-09). Automatic linking by email is not built on purpose.

## 5. Not built here (do not assume it exists)

- Built since this record (API-07, `backend/auth/jwks.js`): download and cache of the key set, and a refetch on an unknown key id with a cooldown. Not run against a real provider.
- The HTTP login, callback and sign-out routes, cookies and CSRF protection.
- **Invitations:** built since this record (API-03, migration 0016). We store no email, so instead of a hash of the address the admin gets a single-use code with an expiry and hands it to the person, who signs in and redeems it. Trade-off: whoever holds the code can use it (`backend/db/README.md` "Invitations").
- Rate limiting of sign-in and codes (the platform has its own; ours is API-10).
- MFA, SAML, institution OIDC configuration.

## 6. Consequences

Good: no passwords in our system; the pilot can start with the platform's email sign-in; the same verifier later accepts a customer's OIDC provider. Costs: an email sending domain and service are needed even on the free tier; learners depend on email delivery; the platform is a single point for sign-in; the open items in section 3 must be checked on the real project.

Reversal triggers: unreliable email delivery for the pilot (switch to option A); a customer requiring SSO (add their issuer to the allow-list, ADR-0001 4.2 limits apply); a finding that the platform cannot sign tokens asymmetrically.

## 7. Sources (read 21 Dec 2026)

- Supabase, "Send emails with custom SMTP": https://supabase.com/docs/guides/auth/auth-smtp
- Supabase, "Auth rate limits": https://supabase.com/docs/guides/auth/rate-limits
- Supabase, "Production checklist": https://supabase.com/docs/guides/platform/going-into-prod
- Supabase, "Passwordless email sign-in" and "Login with magic link": https://supabase.com/docs/guides/auth/auth-email-passwordless and https://supabase.com/docs/guides/auth/passwordless-login/auth-magic-link
- Supabase, "Password-based auth" (PKCE and implicit flows): https://supabase.com/docs/guides/auth/passwords
- IETF RFC 7636 (PKCE) and RFC 9700 (OAuth 2.0 security best current practice).

## 8. Owner decisions (21 December 2026)

1. **Sign-up is open for the pilot:** any email address may create an account on first sign-in (the default in section 4). Because sign-up is open, the per-address limits in section 4 and the platform's email rate limits [doc] are the only brake on abuse and cost until API-10 (cost controls) exists. Invitations (section 5) stay unbuilt.
2. **Still open:** the sending domain and email service (a cost, even on the free tier).
