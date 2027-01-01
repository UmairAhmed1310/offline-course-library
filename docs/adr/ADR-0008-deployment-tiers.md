# ADR-0008: Deployment levels and when each one is built

| | |
|---|---|
| **Status** | **Proposed.** Needs the owner (money and hosting terms). Nothing is bought, deployed or built by it |
| **Date** | 30 December 2026 |
| **Task** | STR-04 (blueprint Phase 0) |
| **Decision owner** | The owner |
| **Base** | `main` at `ad553a7` |

## 1. Proposed decisions
One code release serves every level. A difference is configuration or operations, never a customer fork.

| Level | What it is | When it is built | State on 30 December 2026 |
|---|---|---|---|
| A. Shared hosted | One service, many tenants (ADR-0001) | First | Backend code and tests exist; no backend is deployed |
| B. Branded host name | A customer subdomain or domain on A | When a pilot needs it | Tooling and draft (`docs/HOSTED-TENANT.md`); no domain connected |
| C. Dedicated | One customer's own database, service and storage | After a paying customer or clear procurement need | Design only (`docs/DEDICATED-HOSTING.md`) |
| D. Customer-managed | The customer runs it | Only for a written, paid requirement | Not offered (`docs/SELF-HOST-DISCOVERY.md`, `docs/CONTAINER-DEPLOYMENT.md`) |

## 2. The limit the owner has to know
ADR-0001 rev 2 says **free plans only**. That allows building and testing. It does not clearly allow a paid customer:

- `docs/HOSTED-TENANT.md` records that the current app host's free plan is for non-commercial personal use only (read 23 December 2026; recheck).
- `docs/DEDICATED-HOSTING.md` says free plans are for testing with made-up data only. ADR-0001 section 4A allows real learner data on the free database plan only after a restore drill, with no uptime promise. These two need one answer.

**Proposed:** keep free plans while all data is made up. Before the first paid pilot or real learner data, the owner chooses one:

| Choice | Effect |
|---|---|
| 1. Pay for plans that allow commercial use and backups | Changes the ADR-0001 constraint; the pilot price must cover it |
| 2. Stay free and run an unpaid pilot only | The app host's terms still need checking for an institutional pilot |
| 3. Host on the institution's own systems | That is level D, which is not built |

## 3. Acceptance to move up a level
- A: two-tenant isolation tests pass on a hosted database, and a restore drill has passed.
- B: offline and install checks pass on the customer's host name in supported browsers.
- C: the criteria in `docs/DEDICATED-HOSTING.md` section 6.
- D: every gate in `docs/SELF-HOST-DISCOVERY.md` is yes.

## 4. Rollback
Documents only.
