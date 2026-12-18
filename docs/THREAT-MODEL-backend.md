# Threat model: first hosted backend (control plane and sync)

| | |
|---|---|
| **Status** | **Draft, rev 2 (free-tier only, per owner).** Proposed controls, not implemented. Nothing here is a claim that the system is secure |
| **Date** | 18 December 2026 |
| **Task** | API-01 (blueprint Phase 4) |
| **Companion** | `docs/adr/ADR-0001-backend-and-hosting.md` (proposed Option C) |
| **Base** | `main` at `ec0f459`. No backend exists today; this model is for the backend described in the blueprint |

Labels: **[blueprint]** = required by the blueprint; **[ADR]** = follows the proposed ADR-0001; **[assumed]** = my assumption. "Test" names are proposed test names for the Phase 4 tasks that will build the control; none exist yet.

---

## 1. What is being protected (assets)

| Asset | Why it matters |
|---|---|
| Learner identity and progress events | Personal data; institutional reports depend on it |
| Tenant configuration, memberships, roles | Wrong access means data exposure or account takeover |
| Course packages and entitlements | Content owners' IP; unauthorised distribution |
| Signing keys and service credentials | One leaked key can forge packages or bypass isolation |
| Backups and exports | Contain everything; weakest link if unprotected |
| Availability and cost | Abuse can stop learners or run up the bill |

## 2. Actors and trust boundaries

| Actor | Trust |
|---|---|
| Learner device and browser | **Untrusted.** The client can be modified; any value it sends is data, not authority [blueprint principle 7] |
| Tenant admin or instructor | Trusted for their own tenant only |
| Partner system (ERP, LMS) through the embed or API | Authenticated and scoped per tenant; not trusted with other tenants |
| Support operator | Privileged; access minimised, time-limited, logged [blueprint] |
| Platform operator (us) | Highest privilege; still logged |
| Hosting and database vendor | Trusted to run the platform; not trusted with secrets in plain text |
| Anyone on the internet | Untrusted |

Boundaries: browser to API; API to database; API to object storage and CDN; operator tools to production; partner systems to API; build pipeline to production.

## 3. Assumptions and scope

- Proposed ADR-0001 Option C: our API is the only writer of tenant data; the database has RLS as a second layer; schema is plain SQL migrations.
- Scope: tenants, identity, sync ingest, package registry and delivery, assignments, reporting reads, support access, backups, secrets. **Not covered here:** embed protocol details (Phase 6, INT-01 to INT-03), the client-side package importer and activity sandbox (PKG-03, PKG-07, PKG-11), local browser storage encryption, and high-stakes offline exams. Each has its own gate.
- No claim is made about certifications, compliance or encryption of data on learner devices.

## 4. Threats, controls and the test that proves each control

Ratings are Likelihood / Impact on a Low-Medium-High scale as a starting point for review **[assumed]**.

### 4.1 Tenant isolation

| ID | Threat | L / I | Control | Proving test |
|---|---|---|---|---|
| TI-1 | A client sends another tenant's `tenant_id` and reads or writes its data | M / Critical | Tenant derived from the verified token and server-side membership; payload `tenant_id` ignored or rejected [blueprint] | `cross_tenant_payload_rejected`: for every endpoint, a request carrying another tenant's ID returns no data and changes nothing |
| TI-2 | Horizontal privilege escalation: learner A reads learner B's events in the same tenant | M / High | Per-role access rules in the service layer; learners see only their own events | `learner_cannot_read_peer_events` |
| TI-3 | An application bug or a missing filter bypasses the service layer | M / Critical | RLS on every tenant-owned table, `FORCE ROW LEVEL SECURITY`, policies keyed on a per-transaction tenant setting [ADR]. Default deny if no policy exists | `rls_blocks_query_without_tenant_context`: a raw query with no tenant setting returns zero rows on every table |
| TI-4 | A table, view or function silently bypasses RLS (table owner, `BYPASSRLS` role, view running as its owner, security-definer function, `TRUNCATE`) | M / Critical | Request handlers use a role without `BYPASSRLS` that is not the table owner; no security-definer functions without review; views declared with invoker rights; a migration check lists every table in the tenant schema and fails if RLS is off or forced-off | `schema_audit_every_table_has_forced_rls`; `request_role_is_not_owner_and_not_bypassrls` |
| TI-5 | Cross-tenant references created by mistake (a foreign key to another tenant's row) | M / High | Composite keys with `tenant_id` on every reference [blueprint] | `cross_tenant_foreign_key_rejected` |
| TI-6 | Object storage paths or CDN URLs let one tenant fetch another's files | M / High | Tenant-scoped storage paths; signed, short-lived URLs for private assets; public packages are immutable and hash-addressed and contain nothing tenant-private | `private_asset_url_requires_tenant_membership` |
| TI-7 | Tenant ID leaks through caches, logs or error messages | M / Medium | No tenant data in shared caches without the tenant in the key; logs carry IDs, not content | `cache_key_includes_tenant`; log review checklist |

### 4.2 Authentication and sessions

| ID | Threat | L / I | Control | Proving test |
|---|---|---|---|---|
| AU-1 | Authorization code interception, CSRF, open redirect in the sign-in flow | M / High | Authorization code flow with PKCE, state and nonce, exact redirect URI matching, no implicit or password grant (OAuth 2.0 security best current practice, RFC 9700) [blueprint] | `oidc_flow_rejects_wrong_state_nonce_redirect` |
| AU-2 | Long-lived token or secret leaked through a URL, log or the browser | M / High | Short-lived access tokens; no tokens or secrets in query strings; refresh handled by the platform's session logic | `no_secret_in_url_or_log` |
| AU-3 | Forged or replayed identity token | L / Critical | Verify signature with the issuer's published keys (`kid`), issuer, audience, expiry | `token_with_bad_signature_or_audience_rejected` |
| AU-4 | Account takeover through weak account recovery or account linking | M / High | Linking requires proof of both accounts; recovery goes through the identity provider; sign-out revokes the session | `account_link_requires_both_proofs` |
| AU-5 | A removed learner or admin keeps access | M / High | Membership checked on every request from the database, not only from the token; short token lifetime | `removed_member_loses_access_within_token_lifetime` |

### 4.3 Sync ingest

| ID | Threat | L / I | Control | Proving test |
|---|---|---|---|---|
| SY-1 | Replayed or duplicated events double-count progress | H / Medium | Unique `(tenant_id, event_id)`; insert-or-ignore; duplicate acknowledged, counted once [ADR, blueprint] | `duplicate_batch_counts_once`; `partial_retry_is_safe` |
| SY-2 | Forged events: a device claims progress it did not earn or another learner's progress | H / Medium | Learner, device and tenant bound to the authenticated session; events for a different learner rejected; offline results marked provisional [blueprint] | `event_for_other_learner_rejected`; `provisional_flag_set_until_validated` |
| SY-3 | Oversized or malformed batches exhaust memory or CPU | M / Medium | Body and batch size caps, schema validation, explicit event versions, per-tenant and per-learner rate limits [blueprint] | `oversized_batch_rejected`; `unknown_schema_version_rejected_safely` |
| SY-4 | Clock manipulation or reordering skews reports | H / Low | Server records receive time; client time is advisory; reporting freshness uses receive time [blueprint] | `reports_use_server_time_for_freshness` |
| SY-5 | An old device overwrites newer state | M / High | Append-only events and snapshots derived from events; no whole-history overwrite from a client [blueprint] | `stale_device_cannot_overwrite_history` |
| SY-6 | Learner content or answer text reaches the server unintentionally | M / High | Allow-list of event fields; answer text and course source are not accepted by default [blueprint principle 10] | `disallowed_field_rejected` |
| SY-7 | A rejected event silently disappears | M / Medium | Per-event accept or reject with a reason returned and logged; client keeps "needs attention" state [blueprint] | `rejected_events_listed_with_reason` |

### 4.4 Package registry and delivery

| ID | Threat | L / I | Control | Proving test |
|---|---|---|---|---|
| PK-1 | A tampered or malicious package is distributed | M / Critical | Release signing with a key kept out of the browser and the repository; clients verify signature and per-asset hashes; no executable package script [blueprint] | `tampered_manifest_rejected`; `asset_hash_mismatch_rejected` |
| PK-2 | A package is rolled back to a vulnerable version, or a learner is pinned to a withdrawn one | M / Medium | Immutable releases; a signed manifest lists the current version and minimum runtime; rollback is an explicit new release | `withdrawn_version_not_served_as_current` |
| PK-3 | Unentitled download of a paid or private package | M / High | Server-checked entitlement before issuing a download URL; URLs short-lived | `download_requires_entitlement` |
| PK-4 | CDN cache poisoning or serving a stale manifest | L / High | Hash-addressed immutable blobs; manifests short-cached; hash verified by the client | `cdn_blob_hash_verified_by_client` |
| PK-5 | Signing key leak | L / Critical | Key in a secret store with restricted access, rotation and revocation procedure written before first external distribution [blueprint] | Documented key-rotation drill |

### 4.5 Privileged access and operations

| ID | Threat | L / I | Control | Proving test |
|---|---|---|---|---|
| OP-1 | Support impersonation is abused or forgotten | M / High | Minimise impersonation; time-limited; every privileged access logged with who, what, tenant, when [blueprint] | `support_access_expires_and_is_logged` |
| OP-2 | Service or admin credentials leak (repository, logs, browser bundle) | M / Critical | Secrets only in the platform secret store; never in the repository or client code; secret scanning in CI; rotation procedure | CI secret scan; `no_service_key_in_client_bundle` |
| OP-3 | A migration or admin job runs with bypass privileges and damages data | L / Critical | Migrations are reviewed, versioned, run with a dedicated role, backed up before apply, with rollback steps [blueprint] | Restore drill before the pilot |
| OP-4 | Audit log is missing or editable | M / Medium | Append-only audit of config, role, package publishing, export and privileged access [blueprint] | `audit_event_written_for_each_admin_action` |

### 4.6 Data lifecycle

| ID | Threat | L / I | Control | Proving test |
|---|---|---|---|---|
| DL-1 | Backups or exports leak data | M / Critical | Backups inside the vendor's controls; exports require an admin role, are logged and time-limited; access to backup restore is restricted | `export_requires_admin_and_is_audited` |
| DL-2 | Deletion request not honoured everywhere | M / High | Documented deletion path covers events, derived rows, exports and backup expiry; stated in the DPA [blueprint] | `learner_delete_removes_events_and_derived_rows` |
| DL-3 | Data kept longer than agreed | M / Medium | Tenant retention setting; scheduled purge job with a log | `retention_purge_removes_expired_events` |
| DL-4 | The full backup file from a device contains diagnostic answer keys and course text | M / Medium | **Open owner decision** (status file risk 7). Sync design excludes these by default. Keep decision separate | Not a backend test; tracked as a decision |

### 4.7 Availability, abuse and cost

| ID | Threat | L / I | Control | Proving test |
|---|---|---|---|---|
| AV-1 | Request flood or a stuck client loops and drives up cost | M / Medium | Rate limits, batch limits, client back-off, cost dashboard and alerts (API-10) [blueprint] | `rate_limit_returns_429_with_retry_after` |
| AV-2 | Sync backlog grows unnoticed | M / Medium | Sync-backlog-age and failure-rate metrics with alerts | `backlog_alert_fires_above_threshold` |
| AV-3 | Platform outage stops learning | M / Medium | Learning continues offline by design; sync resumes without loss; backup and restore objectives defined after the first hosted baseline [blueprint] | Client test: study and save with the API unreachable (already a Phase 3 goal) |
| AV-4 | Free-tier limits (projects paused when idle, no automatic backups, 500 MB cap) cause downtime or data loss | H / High | **Owner chose free tier.** Own scheduled dump kept outside the project, keep-alive request, size alert at 70%, test data only until a restore drill passes, best-effort terms (ADR-0001 section 4A) | `restore_drill_recovers_dump_into_scratch_project`; `db_size_alert_fires_at_70_percent`; `backup_job_failure_alerts_owner` |
| AV-5 | Our own backup copies leak or are lost | M / High | Copies stored in a private, access-limited location, no backup in the repository, 7 dated copies, expiry stated in the DPA | `backup_store_not_public`; `backup_contains_no_service_key` |

### 4.8 Supply chain

| ID | Threat | L / I | Control | Proving test |
|---|---|---|---|---|
| SC-1 | A compromised dependency or release | M / High | Pinned dependencies, review of new ones, signed releases, SBOM for production deployments [blueprint] | `lockfile_unchanged_without_review` (CI); SBOM generated per release |

## 5. Residual risks accepted at this stage

- A single-person operation: privileged access depends on one or two people. Mitigated only by logging and secret-store discipline.
- Vendor dependence on the platform's auth and storage until an adapter boundary exists. Mitigated by plain SQL schema and our own API.
- Offline results are not tamper-proof. The blueprint already restricts high-stakes use.

## 6. How this model is kept honest

1. Each Phase 4 task (API-02 to API-11) lists the threat IDs it closes and adds the named test.
2. A threat is **closed** only when its test exists and passes in CI. A control that exists but has no test stays "proposed".
3. The cross-tenant suite (TI-1 to TI-7) runs on every pull request once two test tenants exist, and a failure blocks merge (guardrail metric: cross-tenant access test failures target zero).
4. Review this document when the identity provider, the database host, or the sync event schema changes.

## 7. Open questions for the owner and counsel

- Which jurisdiction and data-location rules apply to the pilot institution?
- Who is controller and who is processor for learner data (assumption to confirm, see the blueprint's contract pack)?
- Will minors use the pilot? If yes, safeguarding and consent requirements change several rows above.

## Sources

- PostgreSQL, "5.10 Row Security Policies": https://www.postgresql.org/docs/current/ddl-rowsecurity.html
- IETF RFC 9700, OAuth 2.0 security best current practice: https://www.rfc-editor.org/rfc/rfc9700.html
- OWASP cheat sheets cited by the blueprint (HTML5 Security, File Upload, Path Traversal)
- Blueprint `Learning_Infrastructure_Product_Blueprint.md` v1.0, sections on multi-tenancy, sync, packages, security gates
- `docs/adr/ADR-0001-backend-and-hosting.md`
