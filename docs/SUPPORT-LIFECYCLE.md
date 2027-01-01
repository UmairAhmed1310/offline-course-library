# Support lifecycle

**Task:** DEP-07 · **Status:** draft. The owner accepted the choices in section 6 (24 December 2026); nothing is offered to any customer yet. There is no service level, support desk or guaranteed response time. **Self-hosting is not offered** (`docs/SELF-HOST-DISCOVERY.md`).

## 1. Supported versions (proposed)
- **Hosted app:** only what is deployed from `main`. There are no numbered releases yet, so there is no older version to support.
- **Before any self-hosted or pilot agreement:** tag each release, state its number in the app, and support the latest release and the one before it for an agreed period. No long-term release (LTS) until the capacity to maintain one exists.
- **Browsers:** no supported-browser list has been verified (RT-08). Do not promise one.

## 2. Data and contract versions
A change that an older reader cannot handle gets a new version number, a migration or compatibility rule, tests, and backup and rollback notes.

| Contract or store | What it covers |
|---|---|
| IndexedDB `olib-v2`, version 1 | Data saved in the learner’s browser (since T1.12b-3) |
| IndexedDB `olib`, version 1 | The older copy, left untouched after the move (`docs/STORAGE-V2.md` section 16) |
| `olib-package/2` | Course package |
| `olib-activity/1` | Activity file |
| `olib-diagnostic/1` | Diagnostic map |
| `olib-release/1` | Signed package release |
| `olib-embed/1` | Messages between the app and a page that embeds it |
| `olib-sim/1` | Messages between the app and a simulation from a package |
| `olib-env-registry/1` | Deployment configuration |
| `olib-tenant-config/1` | Tenant configuration |
| `olib-hosted-tenants/1` | Which host belongs to which tenant |
| `olib-review/1` | Private log of the weekly productisation review |
| `olib-tenant-history/1` | Private change history of a tenant configuration |
| `olib-tenant-policy/1` | Tenant feature switches and course rules (not read by the app) |
| `olib-ip-register/1` | Ownership register for custom work (not used by the app) |
| `olib-usability-sessions/1` | Usability session records (not read by the app) |
| `olib-course-review/1` | Course review record (not read by the app) |
| `olib-outcome-skill-mapping/1` | Outcome-skill mapping bundle (not read by the app) |
| `olib-review-roster/1` | Reviewer roster record (not read by the app) |
| `olib-review-sample/1` | Review sample of a course wave (not read by the app) |
| `olib-extension/1` | Extension manifest (proposed; nothing loads extensions) |
| `olib-connection/1` | Settings of one tenant connection (no connector exists yet) |
| `olib-host-api/1` | Host interface an extension declares it needs (name only; not defined or built) |
| `olib-brand/1` | Public brand file of a hosted tenant |
| `olib-brand/2` | Same, with logo and attribution |
| Database migrations 0001 to 0019 | Backend tables (not deployed) |

What the app does with course contracts is in `docs/CONTRACTS.md` section 14.

## 3. Upgrades and rollback
- Before a release that changes saved data: tell learners to make a full backup, and try the upgrade on a copy of older data.
- Rolling back the app means deploying the earlier commit. **This is not safe if the newer version already changed saved data** in a way the older one cannot read. Then fix forward.
- Some database down migrations destroy data (`backend/db/README.md`). Dump before running one.

## 4. Incidents (proposed)
Problem and security reports go to one email address that the owner checks. The address is kept outside this repository and given to customers in their agreement.

| Level | Example | First action |
|---|---|---|
| 1 | Learner data lost or exposed; a tenant sees another's data | Stop releases, stop the affected service, tell the owner and security reviewer at once |
| 2 | Learners cannot open or study courses | Roll back if safe (section 3), otherwise fix forward |
| 3 | A feature is broken and there is a workaround | Plan into the next release |

For each level 1 or 2: record time found, effect, cause, fix and who was told. Legal duties to notify people or authorities have **not** been assessed: get legal advice before holding real learner data.

## 5. End of support (proposed)
1. Give written notice at least 90 days ahead, or longer if the agreement says so.
2. Customer exports its data; learners back up in the app.
3. After the agreed date, stop fixes and remove hosted data as the agreement says, including backups when they expire.
4. For a hosted address, follow "Offboarding" in `docs/HOSTED-TENANT.md`.

## 6. Owner decisions (24 December 2026)
1. Reports: one email address, held by the owner.
2. Notice before ending support: 90 days.
3. Response times: none promised.
