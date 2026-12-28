# Customer deployment playbook

**Task:** CFG-08 · **Status:** proposed, not reviewed, **never run with a customer**.

**What can be offered today:** a learner-only pilot of the offline app. Accounts, sign-in, classes, assignments, teacher reports and sync are **not available**: no server is deployed, and there is no screen or route to create a customer, a user or an assignment. Do not promise them.

Each step is marked **Ready** (can be done now), **Part** (some of it) or **Not built**. Keep the customer's filled-in record and registry **outside this public repository**.

| Step | What to do | State | Done when |
|---|---|---|---|
| 1. Fit | Fill in `docs/FDE-FIT-GAP.md` sections 1 and 2 | Ready (proposed) | Every request has a level or a written "no" |
| 2. Agreement | Statement of work, ownership classes, personal data and terms | Manual | Signed, lawyer reviewed. The hosting plan allows commercial use (`docs/HOSTED-TENANT.md`) |
| 3. Tenant file | Copy `config/tenant/example.json`, edit it, check it (`docs/TENANT-CONFIG.md`) | Ready | The check reports no error |
| 4. Registry | Add the host as `pending` and run the check below, with the previous registry | Ready | Exit code 0 |
| 5. Branding | Print the brand file with the command below | **Part**: no page loads it yet, so learners still see the standard name and colour | Customer told this in writing |
| 6. Domain | Follow "Onboarding a domain" in `docs/HOSTED-TENANT.md` | Manual, never tried | Valid certificate, registry entry `active` |
| 7. Accounts and sign-in | | **Not built** as a service | Not offered |
| 8. Courses | Send course files. Each learner adds them: Markdown courses through course import, `.olib.zip` packages on the Course packages screen (early screen; some activity types show text only) | Part | Trial on the customer's own device opens every course |
| 9. Assignments, reports, sync | | **Not built** as a service | Not offered |
| 10. Training | Walk through: add a course, study offline, make a backup, restore it | Manual | Each instructor has done it once |
| 11. Acceptance | Run the checks below | Manual | Results recorded; each failure has an owner |
| 12. Hand-over | Name the support contact, response times, how to report a problem, how to leave | Manual | Customer has it in writing |

```sh
node tools/hosted-tenant.mjs check <registry.json> [previous-registry.json]
node tools/hosted-tenant.mjs brand <registry.json> <tenant-id>
```

## Acceptance checks
Write pass, fail or not run, with the browser and device. Never write "pass" for a check nobody ran.

| # | Check |
|---|---|
| 1 | The site loads over a valid certificate |
| 2 | A course is added and opens |
| 3 | In flight mode the app reopens, a recap can be finished, and progress is there after a restart |
| 4 | A backup restores on a clean browser |
| 5 | Keyboard only, and 200% zoom, on the main screens |
| 6 | A real phone, on each browser the customer's learners use |

## Tell every learner
Progress is stored only in that browser. It does not follow them to another device or address, and clearing site data removes it. Back up regularly. The profile password is a casual lock, not encryption.

## If the rollout fails
Do not change a learner's address once they have started. To stop: tell learners to back up, then follow "Offboarding" in `docs/HOSTED-TENANT.md`. A host name is never given to another customer.

## Keep for each deployment
Customer reference · tenant id and configuration revision · host · app version · course ids and versions · acceptance results and date · open problems · support contact role.
