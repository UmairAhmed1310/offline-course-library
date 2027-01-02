# INT-04.N01 — first-party customer subdomain and TLS acceptance contract

**Status:** operator contract / design evidence only. No customer hostname has been supplied; no DNS or hosting settings were changed and no live domain is claimed.
**Blueprint:** v1.6, Phase 6, INT-04 (P1).
**Related work:** INT-01 launch context, INT-02 parent-origin policy, INT-03 embed protocol, INT-13 first-party offline handoff; ADR-0007 (proposed).

## 1. Purpose and boundary

A customer-controlled first-party HTTPS hostname is the preferred surface when reliable PWA installation and offline study cannot be guaranteed inside a third-party iframe. The hostname provides a first-party browser storage context; it does **not** by itself provide tenant authentication, authorisation, data isolation, sync, or a working offline handoff. Those remain separate contracts and implementations.

This repository currently documents a static Vercel deployment. Its global response policy denies framing, the manifest and service worker use root scope, and the app has no deployed tenant backend. Do not remove the deny-by-default policy or advertise a branded tenant deployment as available on the basis of this document.

## 2. Inputs required before provisioning

The operator must obtain and record all of the following outside this repository before changing DNS:

| Input | Required evidence |
|---|---|
| Customer-owned hostname | Written confirmation from the customer domain administrator; exact FQDN, e.g. `learn.customer.example` (example only) |
| DNS control | Customer confirms who can create and verify records |
| Hosting project | Exact project and production environment; operator has authorised domain-management access |
| Provider instructions | Current domain attachment screen/API gives the exact record type, target and any verification TXT record |
| Canonical host | Decision whether the tenant hostname is canonical or redirects to another customer hostname |
| Tenant binding | Server-side mapping from exact hostname to tenant; do not infer tenant identity from an arbitrary Host header |
| Parent origins | Exact HTTPS parent origins separately approved/configured under INT-02 |
| Support owner | Customer and internal operational contacts for DNS, TLS and expiry/renewal failures |

Never invent a DNS target, IP, TXT token, customer name, or provider state. The example hostname above is documentation-only.

## 3. Provisioning runbook

1. **Preflight:** confirm written domain authority, exact FQDN, tenant mapping plan, hosting project, rollback contact and approved change window.
2. **Attach hostname:** add the exact FQDN to the intended production project using the provider's supported domain workflow.
3. **Publish DNS:** create only the record(s) shown by that project. Common patterns may be CNAME for a subdomain and provider-directed apex records, but the actual provider output is authoritative. Preserve existing mail and unrelated DNS records.
4. **Verify ownership:** complete the provider's DNS verification. Capture the record name/type/value and verification result in a restricted operations record; do not publish secret verification tokens.
5. **Wait for issuance:** confirm the provider reports the certificate as issued and active for the exact FQDN. A DNS-resolved hostname without a valid hostname-matching certificate is not ready.
6. **HTTPS and canonical host:** test HTTP-to-HTTPS behaviour and any canonical redirect. Reject redirect loops, downgrade redirects, open redirects and cross-tenant hostname fallbacks.
7. **Tenant routing:** verify the application resolves the exact hostname to the intended tenant on the server. Unknown hosts must fail closed; Host/X-Forwarded-Host values must be trusted only from the configured hosting proxy.
8. **PWA check:** load the manifest and service worker on the customer origin. Confirm manifest `id`, `start_url`, `scope`, icon URLs and service-worker registration remain same-origin and scoped to the intended app. Confirm cache names are isolated by origin and that a deployment update does not strand the previous shell.
9. **Offline handoff:** execute INT-13's first-party capability, package, offline/restart, reconnect/sync and safe-return checks on the declared browser/device matrix.
10. **Record:** retain exact deployment commit, provider domain status, DNS observation, certificate hostname/validity, browser versions, test results and operator role. Redact account IDs and verification secrets.

## 4. Host and security policy

- Use HTTPS only. Do not enable the tenant hostname until TLS is valid and the exact host is verified.
- Keep unknown-host handling deny-by-default. Never map unknown hostnames to a default tenant.
- Hostname routing is not authentication. Every request still requires the approved tenant/session authorisation.
- Parent framing permissions are separate from customer hostname routing. INT-02 must continue to use exact tenant-approved parent origins. Do not add wildcard `frame-ancestors`, wildcard `postMessage`, or a blanket relaxation of `X-Frame-Options`.
- The current global `frame-ancestors 'none'` / `X-Frame-Options: DENY` policy is appropriate for the present standalone static app. Any future per-tenant header change is a high-tier gate-file change and requires the approved INT-02 design, exact host mapping, preview verification, owner and security reviewer approval.
- Do not place launch codes, learner identifiers, progress or course content in redirect query strings. Preserve the INT-01/INT-13 one-time exchange and no-referrer requirements.
- Do not share cookies across unrelated customer domains. Session cookies must be Secure, HttpOnly where applicable, and have a narrowly scoped SameSite policy appropriate to the approved first-party flow.
- Do not treat certificate issuance as proof that tenant isolation, PWA installability or offline persistence works.

## 5. Acceptance matrix

| ID | Scenario | Expected result | Evidence |
|---|---|---|---|
| D01 | Customer hostname not verified | No production enablement; default app unaffected | Provider state |
| D02 | Correct DNS records published | Provider verifies exact FQDN | Redacted DNS/provider capture |
| D03 | Certificate pending/invalid/mismatched | Host not announced as ready; safe failure shown | TLS inspection |
| D04 | Valid HTTPS hostname | No mixed content or downgrade; certificate matches FQDN | Browser/network record |
| D05 | HTTP request | Redirects only to approved HTTPS canonical URL; no loop | Redirect trace |
| D06 | Unknown hostname | Fails closed; no default-tenant content/session | Negative host-routing test |
| D07 | Host-header spoof / forwarded-host mismatch | Rejected or normalised by trusted proxy boundary | Negative test |
| D08 | PWA manifest and service worker | Same-origin URLs and expected root scope; install prompt/criteria verified per browser | Browser application panel |
| D09 | Offline and restart | First-party package remains usable and pending progress persists | INT-13 H07 evidence |
| D10 | Parent origin not allow-listed | Embedding refused; domain hosting does not bypass INT-02 | Cross-origin browser test |
| D11 | Certificate renewal/expiry scenario | Monitoring detects impending expiry or provider failure; documented escalation | Alert/test record |
| D12 | Domain offboarding | Tenant access disabled before DNS detachment; no stale tenant mapping or shared session | Offboarding record |

A row passes only with retained evidence tied to the exact hostname, commit/deployment, provider environment, browser/device and date. Otherwise mark **Blocked**, **Fail**, or **Not run**.

## 6. Monitoring and operations

- Monitor provider domain verification and certificate status using supported provider alerts or an approved external monitor.
- Define an internal alert owner and customer escalation path before production use.
- Test the certificate renewal/expiry alert path; do not assume the provider's automatic renewal is a complete operational control.
- Keep DNS ownership and hosting access separated where practical. Use named operator accounts and least privilege.
- Record outages, certificate failures, DNS changes and domain ownership changes in the operational incident log.
- Re-test PWA installability and offline shell after hostname, redirect, service-worker or hosting changes.

## 7. Rollback and offboarding

**Provisioning rollback:** disable tenant hostname routing at the application/hosting layer first; verify the hostname no longer serves tenant content; then remove the hostname from the hosting project and ask the customer DNS administrator to remove only the records created for this service. Retain the evidence and change record. Do not delete unrelated DNS records.

**Certificate failure:** suspend enablement or direct users to the separately approved canonical first-party origin; do not bypass TLS validation or ask users to proceed through certificate warnings.

**Offboarding:** revoke tenant sessions and integrations using their own approved procedures, disable hostname-to-tenant mapping, verify no tenant data is served, detach the hostname, and confirm DNS cleanup. Domain ownership must never be transferred to another tenant while stale routing/session state remains.

This documentation-only delivery changes no DNS, certificate, hosting, application or tenant data. Deleting this folder is the rollback for the document itself.

## 8. Test record template

| Field | Value |
|---|---|
| Task/run ID | |
| Customer-approved FQDN | |
| Hosting project/environment | |
| App commit/deployment URL | |
| DNS record types and values (redacted if sensitive) | |
| Provider verification result/time | |
| Certificate subject/SAN and validity | |
| Canonical URL and redirect trace | |
| Tenant-routing test result | |
| Browser/device/OS/version | |
| Manifest and service-worker scope result | |
| Offline/restart/sync evidence | |
| Parent-origin negative test | |
| Renewal alert test | |
| Rollback/offboarding rehearsal | |
| Operator/reviewer roles and UTC date | |
| Defects and limitations | |

## 9. Review gate

P1 deployment/integration work. Owner and security reviewer approval are required before changing gate files or enabling a customer host. A customer domain administrator must confirm domain ownership and DNS changes. The hosting provider's live project settings must supply DNS targets. This document is not approval to make those changes.
