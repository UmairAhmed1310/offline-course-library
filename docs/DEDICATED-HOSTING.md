# Dedicated hosting for one customer (design)

**Task:** DEP-03 · **Status:** design note only. **Nothing is provisioned, automated, bought or tested.** It is built only after a paying customer or a clear procurement need.

## 1. What "dedicated" means here
One customer gets its own copy of every part that holds or serves its data. The code is the same release as the shared service: no forks.

| Part | Own per customer |
|---|---|
| Static app deployment and host name | Yes (`docs/HOSTED-TENANT.md`) |
| Database and sign-in project (`docs/adr/ADR-0001-backend-and-hosting.md`) | Yes |
| API service and package storage | Yes |
| Secrets and administrator access | Yes, never shared or copied between customers |
| Backups | Yes, stored outside the database project |
| Source code and release signing key | No, shared |

## 2. What is missing before this can exist
- A deployable API service and a tested way to apply the migrations to a hosted database.
- Automated provisioning and a restore drill that has passed.
- A paid plan with a host that allows commercial use. Free plans are for testing with made-up data only.
- The customer's data location requirement.

## 3. Provisioning (to be automated, in this order)
1. Record the order, data location and named roles.
2. Create the database and sign-in project in that location.
3. Apply migrations; run the two-tenant isolation tests against it with synthetic data.
4. Create secrets in the host's secret store; check configuration with `tools/envcheck.mjs`.
5. Deploy the API, then the app; connect the host name.
6. Take a backup and restore it into a scratch project.
7. Run acceptance checks; only then load real data.

A step that fails stops the run. Running it again must not create a second copy of anything.

## 4. Running it
| Area | Proposed minimum |
|---|---|
| Backup | Daily, at least 7 dated copies; restore drill before real data and then every 3 months |
| Observability | Uptime, error rate, sync backlog, database size, backup age. No course text or answers in logs |
| Updates | Same release to a preview first, then each customer; record which version each runs |
| Recovery | Restore the database, redeploy the recorded version, verify. Time and data-loss targets are not set: measure a drill first |
| Ending | Export, then delete the deployment, database, storage and secrets; backups expire as agreed (`docs/SUPPORT-LIFECYCLE.md`) |

## 5. Cost per customer
Use `node tools/selfhost-cost.mjs figures.json` (fields in `docs/SELF-HOST-DISCOVERY.md`). For a dedicated service:
- `otherCostPerYear`: hosting, database, storage, domain and monitoring fees for this customer, from current price pages.
- `otherSetupCost`: one-time fees and legal review.
- `supportHoursPerMonth`, `upgradesPerYear`, `hoursPerUpgrade`, `incidentHoursPerYear`: your estimates, replaced by measured hours once a customer runs.

The blueprint asks for a **known** cost per tenant. An estimate from this calculator is not that.

## 6. Acceptance criteria for a future build
- One command creates a customer environment from an empty account, and a second run changes nothing.
- No secret, database or storage location is shared between two customers.
- Restore drill passes, with its time and data loss recorded.
- An update and a failed update are both rehearsed.
- Ending a customer removes every resource listed in section 1.
- Measured yearly cost per customer is recorded.
