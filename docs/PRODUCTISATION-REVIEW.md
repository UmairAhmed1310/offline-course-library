# Weekly productisation review

**Task:** CFG-10 · **Status:** proposed, not reviewed, no review has been held. It turns customer requests into product decisions, so one product does not become many copies.

## Each week (30 minutes is enough)
**Who:** the owner (product decision) and whoever handled the customer requests. One person may hold both while the team is small.

1. Add each new request to the log (classify it first with the fit-gap workflow, CFG-07).
2. Give each an outcome: `setting`, `reusable`, `customer-owned`, `declined` or `deferred`.
3. Put every `reusable` one in the product backlog and record its reference.
4. Check ownership before reusing anything from customer work (CFG-09). When in doubt, do not reuse.
5. Confirm that no customer has a separate long-lived copy of the product. A temporary branch for one task is not a copy.
6. Run the check and fix what it lists:

```sh
node tools/review-check.mjs review-log.json
```

It flags: a request with no outcome after 7 days, `reusable` without a backlog reference, a fork, duplicates and incomplete entries.

## The log
Keep it **outside this public repository**. References only, no names.

```json
{ "schema": "olib-review/1", "requests": [
  { "request": "cust-a/12", "received": "2026-12-21", "outcome": "reusable",
    "reviewedOn": "2026-12-28", "backlog": "ISSUE-1", "fork": false } ] }
```

## Limits
- Nothing runs it automatically, and it believes what is written: it cannot detect a fork in the repository.
- It does not check that the backlog item exists.

**Rollback:** revert the commit. The log is outside the repository.
