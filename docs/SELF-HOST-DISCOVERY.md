# Self-host discovery and price test

**Task:** DEP-04 · **Status:** draft form. **No customer has been asked and no price has been tested.**

**We cannot offer self-hosting today.** The backend is database migrations and libraries, with no server, container or upgrade path (DEP-05 to DEP-07 are not built). The static app can be served by another web server, but the security headers in `vercel.json` would have to be reproduced there, and that has not been tried. Do not promise dates.

## Gate: go on only if all are yes
1. A named organisation has put the requirement in writing.
2. A hosted option (shared, or dedicated) does not meet it, and they can say why.
3. A budget holder has agreed to pay for setup **and** a yearly support fee.
4. We have the people to support it for the whole term.

Any "no": record the reason, offer hosted, stop. Keep answers **outside the public repository**.

## 1. Requirement
| Question | Answer |
|---|---|
| What rule or constraint forces self-hosting? Who set it? | |
| Would a dedicated hosted environment satisfy it? | |
| Number of learners and staff; needed by when; for how long | |
| How is success accepted? | |

## 2. Network and data
| Question | Answer |
|---|---|
| Internet access from the server: full, restricted or none | |
| Who provides server, database, storage, domain and certificates | |
| Where must data stay; which data may we never see | |
| Sign-in system (OIDC, SAML, other) | |
| May we have remote access for support? How, and who approves | |
| Who applies security updates, and how fast | |
| Backup, restore test and retention requirements | |

No internet access also needs offline licensing and updates (DEP-06).

## 3. Who does what (proposed; agree per customer)
R does the work, A is accountable, C is consulted.

| Activity | Us | Customer |
|---|---|---|
| Server, network, domain, certificates | C | R, A |
| Install | R | A |
| Application releases and fixes | R, A | C |
| Applying upgrades | C | R, A |
| Operating system and database patches | C | R, A |
| Backups and restore tests | C | R, A |
| Keys and passwords of their installation | C | R, A |
| Security incident on their installation | C | R, A |
| Fault in our software | R, A | C |

## 4. Support budget and price
Fill a JSON file with your own figures (keep it out of the repository), then run `node tools/selfhost-cost.mjs figures.json`. Use one currency throughout.

| Field | Meaning |
|---|---|
| `hourlyRate` | What one hour of our work costs us |
| `setupHours` | Discovery, install, acceptance, training |
| `supportHoursPerMonth` | Ordinary questions and fixes |
| `upgradesPerYear` | Releases we help them apply |
| `hoursPerUpgrade` | Our hours for each |
| `incidentHoursPerYear` | Reserve for urgent problems |
| `otherSetupCost` | Legal review, test hardware and similar, once |
| `otherCostPerYear` | Test environment, tools and similar |
| `marginPercent` | Share of the price left after cost, below 100 |

The result is a floor from your estimates, not a market price. It leaves out tax and the cost of building DEP-05 to DEP-07; add a share of that under `otherSetupCost` if this customer is to pay for it.

## 5. Price test
1. Quote the setup fee and yearly fee to the budget holder in writing, after legal review.
2. Record: accepted, countered (their figure) or refused (their reason).
3. Build nothing for self-hosting until there is a signed order.
