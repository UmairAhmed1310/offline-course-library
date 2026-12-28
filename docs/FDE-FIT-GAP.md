# Customer fit-gap workflow

**Task:** CFG-07 · **Status:** proposed, not reviewed, not yet used with a customer. It is a working checklist, not a contract or legal advice.

Use it for every customer request, before any price, date or code is promised.

**Keep filled-in copies outside this public repository**, with restricted access. Use roles and reference ids, not personal names. Never record passwords, keys or learner records.

## 1. Discovery (one per customer)
| Item | Answer |
|---|---|
| Customer reference | |
| Problem in the customer's words, how often, what it costs them | |
| Who uses it, who administers it, who holds the budget (roles) | |
| Current steps, as observed | |
| Systems involved (LMS, ERP, student records, sign-in) and versions | |
| Learner age range and any safeguarding duty | |
| Personal data involved, why, how long it is kept, where it must stay | |
| Devices, browsers, how often offline | |
| Accessibility needs | |
| What would prove success, and by when | |

## 2. One row per request
Ask in this order and **stop at the first "yes"**.

| Question | If yes |
|---|---|
| 1. Does the standard product do it today? | Show it. No build |
| 2. Can a setting express it safely? (`docs/TENANT-CONFIG.md`) | **L0** |
| 3. Does a supported standard or documented integration cover it? (`docs/INTEGRATIONS.md`: check the status, because most are not usable yet) | **L1** |
| 4. Can a reusable adapter or extension do it without a fork? (extension contract, CFG-05) | **L2** |
| 5. Is it needed only by this customer, and will they pay for building and upkeep? | **L3** |
| 6. Does it need a change to the shared product or a shared data format? | **L4** |

If none applies, **decline or defer** and write why.

| Level | Meaning | Who must approve |
|---|---|---|
| L0 | Configuration | Field engineer, inside the approved settings |
| L1 | Standard integration setup | Field engineer and an integration checklist |
| L2 | Reusable adapter or extension | Core engineering review and a versioned contract |
| L3 | Customer-specific deliverable | Product, architecture and commercial approval; signed statement of work |
| L4 | Core product change | Product roadmap decision; core team owns it |

A request that touches sign-in, permissions, stored data, deletion, signing or personal data also needs a **security review**, whatever its level. A long-lived customer copy (fork) of the product is not an option.

While the team is small, one person may hold several of these roles. That person still records which role approved, and does not approve their own high-risk work.

**Request record:** reference · requirement · level or declined · reason · owner · budget · acceptance test · who supports it · versions it works with · security and privacy risk · ownership class. Do not accept work while any of these is empty.

## 3. Solution blueprint (L2 to L4, and any L1 touching personal data)
- What will change, and what will not
- Data flow: what is collected, where it goes, who sees it, how it is deleted
- Behaviour offline and when the other system is down
- What the customer must provide, and by when
- Tests, rollout, rollback and support hand-over
- Parts not built yet that it depends on

## 4. Statement of work checklist
- [ ] Scope, and what is excluded
- [ ] Deliverables, each with an acceptance test
- [ ] Ownership class per deliverable (CFG-09: `background`, `reusable`, `customer-owned`, `third-party`) and any written reuse right
- [ ] Customer content and data: rights confirmed, processing terms, export and deletion
- [ ] Assumptions, customer duties, how changes are agreed and priced
- [ ] Fees, milestones, support period and who maintains it afterwards
- [ ] No claim of certification, secure exams or a feature that is not built
- [ ] Reviewed by a lawyer before the first signature

**Before code starts (L2 to L4):** the statement of work is signed and the CFG-09 gate passes.

## 5. Review
Each week, mark every new request: setting · reusable product opportunity · customer-owned work · declined or deferred. Reusable ones go to the product backlog.

## Example (fictional)
| Request | Level | Why |
|---|---|---|
| Show our name and colour | L0 | Settings exist. Showing them in the app still needs the CFG-02 hook-up |
| Send grades to our LMS | L1 intended, **deferred** | LTI is not built |
| A one-off report layout | L3 | Only this customer needs it |
| Our own build of the app | Declined | A fork |
