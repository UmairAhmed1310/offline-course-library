# Tenant configuration history: `olib-tenant-history/1`

**Task:** CFG-04 · **Status:** proposed, not reviewed. A command-line tool; **there is no admin screen**, and the app does not read the result.

One history file per tenant records each change to its `olib-tenant-config/1` configuration (`docs/TENANT-CONFIG.md`). **Keep it outside this public repository**, and back it up.

```sh
node tools/tenant-history.mjs init      history.json <tenant-id>
node tools/tenant-history.mjs preview   history.json new-config.json
node tools/tenant-history.mjs propose   history.json new-config.json developer
node tools/tenant-history.mjs approve   history.json <revision> owner
node tools/tenant-history.mjs active    history.json
node tools/tenant-history.mjs history   history.json
node tools/tenant-history.mjs rollback  history.json <revision> developer
```
`reject` takes the same arguments as `approve`.

## Rules
- Roles: `owner`, `tenant-admin`, `developer`. Only the first two approve, never their own proposal.
- A proposal is not live. The live configuration is the **newest approved revision that is still valid**, so a broken one leaves the last working one in place.
- Revision numbers only go up. Rollback proposes earlier content as a new revision, which needs approval.
- An older waiting proposal cannot be approved over a newer live one.

## Limits
- The role is whatever the person types. **This records decisions; it does not prove who made them.**
- Anyone who can edit the file can change the history.
- A configuration file holds no tenant id, so the tool **cannot tell that you gave it another customer's file**. Read the preview before proposing.
- Two people writing at once: the last write wins.
- Covers the configuration only, not the policy file (CFG-03).
- At most 1000 revisions.

**Rollback of this task:** revert its commit. History files are outside the repository; each entry holds a complete configuration.
