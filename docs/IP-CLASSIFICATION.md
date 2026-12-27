# Ownership classification and build gate: `olib-ip-register/1`

**Task:** CFG-09 · **Status:** proposed, not reviewed. **This is a working process, not legal advice.** Signed agreements, licences and the law decide ownership; a lawyer should check the wording before the first customer contract.

**Rule:** no custom work starts until every part of it is classified and approved.

## The four classes
| Class | Meaning | Needed besides evidence |
|---|---|---|
| `background` | Existed before the engagement | |
| `reusable` | General platform part, meant for reuse | `reuseAllowed: true`; an agreement if customer-funded |
| `customer-owned` | Allocated to the customer by the agreement | agreement or SOW reference |
| `third-party` | Someone else's, used under a licence | licence and source (exact version) |

Customer data and content is not a fifth class: set `customerData: true`. Split mixed work into one entry per part. If a part cannot be split or its rights are unclear, keep it `pending`.

## Never assume
Paying for work, writing it, storing it in our repository or finding it on the public web does not by itself give ownership or reuse rights. Customer-owned or customer-funded work is never reused without a written `reuseBasis`.

## Approval
- The **owner** approves every part. The **security reviewer** also approves parts with customer data or third-party material.
- An approval from the proposer's own role does not count.
- An approval belongs to one `revision`. Raise the revision whenever the content, purpose, licence or agreement changes; old approvals then stop counting.
- A passed `reviewBy` date blocks again.

## How to use it
1. Keep the real register **outside this public repository** (it names engagements), with restricted access. `config/ip/example.json` is fictional.
2. Add one entry per part, using ids and references only (no names or e-mail addresses). Put the same classes in the statement of work.
3. Before anyone writes code: `node config/ip/ip-gate.mjs <register.json> <deliverable-id>`. Exit code 0 means go; anything else means stop.

## Limits
- Nothing runs this automatically: no CI check, no repository control. A person must run it.
- It cannot verify that an approval really happened or that a referenced document says what is claimed. Whoever can edit the register can write anything in it.
- It does not classify the code already in this repository.
- Retention of evidence follows the agreements and the law; no period is set here.

## Version and rollback
A change an older checker would refuse needs `olib-ip-register/2`. No stored data. To remove this task, revert its commit.

## Owner decisions (defaults taken here)
1. The owner is the ownership approver until another person is appointed.
2. The security reviewer approves customer data and third-party material.
3. The real register lives outside the public repository.
4. No exceptions path: a blocked item stays blocked.
