# ADR-0001: Backend and hosting for the first hosted release

| | |
|---|---|
| **Status** | **Accepted with a free-tier constraint (rev 2, 18 Dec 2026).** The owner stated in chat that no paid plan will be used, and that the other open decisions are accepted by the project reviewers. That acceptance is recorded here from the owner's message; it is not a signed review. |
| **Date** | 18 December 2026 |
| **Task** | API-01 (blueprint Phase 4) |
| **Decision owner** | The owner (technical owner per the blueprint's open-decision table) |
| **Base** | `main` at `ec0f459`. The app has no backend today: it is a static, build-free PWA that keeps all data in the browser |
| **Companion** | `docs/THREAT-MODEL-backend.md` |

Evidence labels used below: **[code]** = checked in this repository; **[doc]** = stated in the cited vendor or standards page, retrieved 18 Dec 2026; **[assumed]** = my assumption, not checked; **[recheck]** = vendor facts that change, to be re-read before any signup or contract.

---

## 1. Context

The blueprint (v1.0, 26 Nov 2026) says the first hosted release needs a *minimal* control plane: tenants, memberships, roles, assignments, package registry and entitlements, an idempotent event-sync endpoint, and basic derived reporting. It says to start with a **modular monolith**, a **relational database**, **object storage and a CDN** for immutable packages, and **no** Kubernetes, message broker, event streaming or warehouse until measured need.

Constraints from the blueprint that this decision must meet:

1. Tenant scope comes from the authenticated server-side context, never from a client-supplied `tenant_id`. Isolation is enforced in the service layer **and** the database layer, with tests.
2. Standards-based identity: OIDC first, SAML only where a customer requires it, OAuth 2.0 authorization code with PKCE for browser clients.
3. Sync is at-least-once with idempotent ingestion by event ID. Server records receive time. Duplicates are acknowledged without double counting.
4. The same release contracts must later run in a dedicated tier and, only if a customer pays for it, a customer-managed tier. Self-hosting is designed for, not built first.
5. Cost must scale with active learners, not with page views (most learning computation stays on the client).

Facts about today's client that shape the server [code]:

- All state is one object stored in IndexedDB under one key. There is no user identity and no server.
- A full backup file already exists (`olib-backup`, schema 1) with a whitelist cleaner. It is the nearest thing to a wire format, but it is a whole-device snapshot, **not** the sync protocol. The sync protocol is the event envelope in the blueprint and is not built.
- The T1.11 write queue exists, so a future outbox can reuse the same "one write at a time, latest state wins" pattern locally.

## 2. Decision drivers (weights are my proposal)

| Driver | Weight | Why |
|---|---|---|
| Cost: no paid plans (owner) | High | Fixed constraint from rev 2 |
| Time to a working pilot with two test tenants | High | The product is unproven commercially; the pilot decides everything else |
| Tenant isolation can be proven by tests | High | Cross-tenant leakage is the critical risk in the blueprint's register |
| Identity: OIDC and SAML without building them | High | Institutions bring their own identity providers |
| Backups, restore and data export | High | Exit and retention are contract terms |
| Monthly cost at pilot scale | Medium | One institution, 30 to 50 learners |
| Path to dedicated and self-hosted tiers | Medium | Designed for, delivered only on paid demand |
| Data location control | Medium to High | Depends on the first customer's jurisdiction **[assumed: not yet known]** |
| Operational burden on a team of one or two | High | The blueprint expects one engineer to carry FDE and product work |

## 3. Options considered

**Option A: Managed backend platform (Supabase).** Managed Postgres, Auth, storage and an auto-generated API. Clients may talk to the database through its API, with row level security (RLS) as the main isolation control.

**Option B: Managed Postgres plus our own API (for example Neon plus a small Node service).** We write and host the API, tenant context, sync ingest and auth integration (an OIDC library plus our own session handling). The database vendor only provides Postgres.

**Option C: Hybrid (recommended, see section 5).** Use Option A's managed Postgres and Auth, but **do not** let browsers write tenant data through the auto-generated API. All learner sync and admin writes go through our own thin API service, which sets tenant context from the verified token and uses RLS as a second, independent layer. The schema lives in plain SQL migrations in this repository, so moving to Option B or to a self-run Postgres later is a hosting change, not a rewrite.

Other families were considered and set aside for now: cloud-vendor primitives (RDS plus Cognito plus API Gateway: more parts and more operations for a team of one), Firebase (not relational; weak fit for the blueprint's relational reporting and RLS requirement), and a full custom stack on a VPS (most control, most operations).

## 4. Evidence

All vendor figures are **[doc] [recheck]**. Prices and plan limits change; re-read the pages before signup.

### 4.1 Row level security is a standard Postgres feature, with known limits

- Postgres RLS restricts which rows normal queries can return or modify. With RLS enabled and no policy, the default is deny. Superusers and roles with `BYPASSRLS` always bypass it, and table owners normally bypass it unless `FORCE ROW LEVEL SECURITY` is set. Operations that apply to the whole table, such as `TRUNCATE` and `REFERENCES`, are not subject to row security. (PostgreSQL docs, section 5.10 "Row Security Policies".)
- Supabase documents the same model: once RLS is enabled, no data is accessible through its API with the public key until policies exist; roles can be given the bypass privilege. It describes the standard multi-tenant setup as a shared schema with a `tenant_id` column and RLS enforcing it, and says that if all access goes through your own server you can enforce isolation in application code instead. (Supabase RLS guide and multi-tenant FAQ.)

Consequence for the design: RLS is a strong **second** layer, not the only one. Our own API must set tenant context and the tests must prove it. This matches the blueprint's "RLS alone is not a complete strategy".

### 4.2 Identity

- Supabase Auth: SAML 2.0 SSO is disabled by default and offered on the Pro plan and above; SSO users are billed per SSO monthly active user beyond a quota (Supabase SAML guide, SSO billing page).
- Supabase announced custom OAuth and OIDC providers on 8 Apr 2026, up to 3 custom providers per project by default, and added a Dashboard option for custom OIDC third-party auth on 17 Nov 2026. Third-party auth requires asymmetrically signed JWTs with a `kid` header, published through an OIDC discovery URL. It is not possible to disable Supabase Auth while using third-party auth. (Supabase blog and changelog.)
- Self-hosted note: custom OIDC providers are listed as available on self-hosted (Supabase features page).

Consequence: OIDC and SAML are covered without writing them, but per-customer provider setup is manual or API-driven, and the 3-provider default limit matters once there are more than a few institutions **[recheck]**.

### 4.3 Cost and backups at pilot scale

| Item | Supabase | Neon (for Option B) |
|---|---|---|
| Free plan | 500 MB database, 50,000 monthly active users, projects paused after 1 week of inactivity, automatic backups **not** included | Free plan listed with 10 GiB storage and 300 compute hours; restore window stated as 7 days on one page and as 6 to 24 hours on others. **Sources conflict [recheck]** |
| Entry paid plan | Pro $25 per organisation per month plus compute (Micro $10 per project, with a $10 credit: a worked example on the pricing page gives $35 per month for a Pro organisation with 2 Micro projects), 8 GB disk included, daily backups with 7-day retention | Usage-based with no monthly minimum, per Neon's pricing explainer; plan names and limits have changed since 2025 |
| Higher compliance tier | Team plan from $599 per month adds SOC 2 and SSO per a third-party summary; **[recheck]** whether SAML needs Team for your case: the SAML guide itself says Pro and above | Business tier from $700 per month with 30-day restore and compliance listed |

Sources: Supabase pricing page and `pricing.md`; Supabase billing docs; Neon pricing page and plan docs. Third-party summaries (CloudZero, SSOJet) were used only to cross-check, not as primary evidence.

Consequence: a pilot should **not** run on the free plan: no automatic backups and projects pause when idle. The realistic pilot floor on Option A or C is about $25 to $35 per month plus egress **[recheck]**. That is small against the cost of the engineer's time, so cost does not decide between options; operational burden and isolation proof do.

### 4.4 Self-hosting path

- Supabase documents self-hosting with Docker Compose as the recommended method. Self-hosted Supabase is community-supported. The docs list features not available when self-hosting, including managed backups and point-in-time restore, and say the operator is responsible for provisioning, security hardening, updates, backups and scaling. (Supabase self-hosting docs.)

Consequence: a customer-managed tier built on Supabase's stack means we inherit an extra product's upgrade and support surface. Option C reduces that risk because our schema and API are plain Postgres plus our own service. The blueprint already says self-hosting is a paid tier only (Tier D).

### 4.5 Data location

I did not verify Supabase or Neon region lists in this research **[assumed, recheck]**. Data location is a blocking question only if the first customer's contract names a jurisdiction. See open decision 2.

## 4A. Owner constraint added in rev 2: free tier only

The owner has ruled out paid plans. Option C stays the choice, but the earlier "paid plan with backups" recommendation is **replaced** by these rules. Free-tier facts are **[doc] [recheck]** from section 4.3.

| Free-tier fact | Rule we adopt |
|---|---|
| No automatic backups | We run our own scheduled logical backup (`pg_dump`) from a scheduled job and keep dated copies outside the database project. A restore drill into a scratch project is done before any real learner data is stored. Until the drill passes, the hosted service holds **test data only**. |
| Project pauses after 1 week of inactivity | A scheduled lightweight request keeps it active during a pilot; the client already works offline, so a pause delays sync but loses nothing. Disclosed to pilot users. No uptime promise is made. |
| 500 MB database | Store events compactly; no course text, answer keys or raw answers (already excluded). Alert at 70% of the limit; define purge or archive of old raw events before reaching it. |
| SAML not on free plans | OIDC or platform email sign-in only. SAML is out of scope until a customer pays for it. |
| Custom OIDC provider availability on free plans not verified | Open: check before relying on it. Fallback is platform email sign-in for the pilot. |
| 2 free projects | One for staging and one for the pilot. Production data never goes in staging. |
| No support or SLA | Pilot terms must say best effort. Do not describe this as a production service. |

Leaving the free tier is a **reversal trigger** (section 5): a customer needing SAML, uptime commitments, region guarantees or point-in-time restore means the owner revisits the paid decision.

## 5. Recommendation

**Adopt Option C for the first hosted release (Tiers A and B in the blueprint), on free plans under the rules in section 4A.**

1. **Database and auth:** managed Postgres with the platform's Auth, on the **free** plan (owner decision), with our own backup job and restore drill as in section 4A.
2. **All tenant data writes go through our own API service** (a small Node or similar service, one deployable, modular monolith). Browsers never receive a key that can write tenant tables directly. The service verifies the token, derives tenant and role from server-side membership tables, and sets the transaction's tenant context.
3. **RLS enabled on every tenant-owned table** as defence in depth, with `FORCE ROW LEVEL SECURITY`, no table-owner reliance, and policies keyed on a tenant setting that the API sets per transaction. The service role or any `BYPASSRLS` role is used only by migrations and named admin jobs, never by request handlers.
4. **Schema as plain SQL migrations in this repository**, versioned, with rollback notes, applied by the release process. No logic that only exists in a vendor dashboard.
5. **Package delivery** from object storage with a CDN as the blueprint says; the database holds manifests and entitlements only.
6. **Identity:** OIDC through the platform for the pilot institution. SAML only when a named customer needs it. Record the per-customer provider limit as a scaling trigger.
7. **Hosting regions:** chosen when the first customer's data-location needs are known (open decision 2).

### Why not the others

- **Option A as the whole design** lets browsers call the auto-generated API directly. That makes RLS the only barrier and every policy mistake a leak. It is the fastest start and the easiest to get wrong.
- **Option B** gives the most control and the cleanest self-host story but costs the most engineering time before the first pilot: session handling, OIDC integration and SAML would all be ours. Revisit if Option C's vendor dependence becomes a problem.

### Reversal triggers (revisit this ADR if any occurs)

- A customer requires a data region the platform does not offer.
- Per-customer identity-provider limits block onboarding.
- The platform's cost per active learner exceeds the agreed gross margin (the blueprint says to measure it).
- A paid customer requires self-hosting before Option B is ready.
- A security finding shows the platform's auth or RLS layer cannot meet the threat model.

## 6. Sync and retention decisions to record with this ADR

These are **proposals** consistent with the blueprint; they become decisions only when the owner accepts the ADR.

| Topic | Proposal |
|---|---|
| Idempotency | Unique constraint on `(tenant_id, event_id)`; ingest uses insert-or-ignore; a duplicate returns "accepted" without double counting |
| Event trust | Server derives tenant, learner and role from the token. Fields named `tenant_id` or `role` in the payload are ignored or rejected |
| Ordering | `device_id` plus `device_sequence` accepted in any order within a batch; gaps are recorded, not rejected; the server stores both client time and receive time, and reporting uses receive time for freshness only |
| Limits | Batch size and body size caps, per-tenant and per-learner rate limits, values chosen with the cost dashboard (API-10) |
| Provisional results | Offline outcomes carry a provisional flag until server validation; official grades follow the blueprint's trust classes |
| Retention | Raw events kept for a tenant-configurable period; derived views rebuilt from events; deletion removes events and derived rows, backups expire on the backup schedule, and this is disclosed in the DPA |
| What never syncs | Course source text, diagnostic answer keys and raw answer text are **not** sent by default (blueprint principle 10) |
| Export | Tenant export in a documented open format is a launch requirement, not a later feature |

## 7. Consequences

**Good:** fastest route to a pilot with two-tenant isolation proof; standard identity; a portable schema; backups from day one.

**Costs and risks:** two things to operate (platform plus our API); vendor lock-in on auth and storage APIs unless we keep an adapter boundary; free-tier limits (pausing, 500 MB, own backups, no SAML, no SLA); platform limits (custom providers, regions, plan features) must be rechecked before signup.

## 8. Exit gate for API-01

API-01 is complete when: this ADR is Accepted (done on the owner's word, see Status); the threat model has been reviewed by the security reviewer; open decisions 2 and 5 below are answered; and the first Phase 4 tasks (API-02 to API-04) reference the accepted ADR.

## 9. Open decisions for the owner (each with a recommended default)

| # | Decision | Recommended default |
|---|---|---|
| 1 | Accept Option C for the first hosted release | **Accepted** (owner, rev 2) |
| 2 | Hosting region and data-location requirement of the first customer | Ask the pilot institution before signup; do not guess |
| 3 | Who holds the service-role or admin credentials, and where they live | **Decided (21 Dec 2026): one named person holds them** (the name is recorded outside the public repository, not here); stored only in the hosting platform's secret store, never in the repository or the browser |
| 4 | Backup retention and restore drill | **Own scheduled dump** (free tier has none): daily, 7 dated copies kept outside the project, restore drill before any real data |
| 5 | First identity provider for the pilot | **Decided (21 Dec 2026):** the institution's own OIDC provider if it has one; otherwise platform email sign-in for the pilot only. SAML only when a paying customer requires it |
| 6 | Whether the full backup file keeps diagnostic answer keys | **Decided (21 Dec 2026): yes, the full backup file may keep them** (it is a learner-held file). The sync design above still excludes them |

## 10. Sources (retrieved 18 Dec 2026)

- PostgreSQL documentation, "5.10 Row Security Policies" and `CREATE POLICY`: https://www.postgresql.org/docs/current/ddl-rowsecurity.html
- Supabase, Row Level Security guide: https://supabase.com/docs/guides/database/postgres/row-level-security
- Supabase, multi-tenant isolation FAQ: https://supabase.com/kb/faqs/database/multi-tenant-isolation
- Supabase, pricing: https://supabase.com/pricing and https://supabase.com/pricing.md
- Supabase, SAML 2.0 SSO for projects: https://supabase.com/docs/guides/auth/sso/auth-sso-saml
- Supabase, custom OIDC providers (blog, 8 Apr 2026): https://supabase.com/blog/custom-oauth-oidc-providers
- Supabase, custom OIDC third-party auth (changelog, 17 Nov 2026): https://supabase.com/changelog/custom-oidc-third-party-auth.md
- Supabase, third-party auth limitations: https://supabase.com/docs/guides/auth/third-party/overview
- Supabase, self-hosting overview and Docker guide: https://supabase.com/docs/guides/self-hosting and https://supabase.com/docs/guides/self-hosting/docker
- Neon, pricing and plans: https://neon.com/pricing and https://neon.tech/docs/introduction/plans
- Cross-checks only: CloudZero and SSOJet summaries of Supabase pricing and SSO.

This ADR contains no legal advice. Contract, privacy and data-location obligations must be confirmed with counsel for the customer's jurisdiction.
