# Tenant policy: `olib-tenant-policy/1`

**Task:** CFG-03, part 1 · **Status:** proposed, not reviewed. **The app does not read it**, so setting a value changes nothing for learners yet.

Files: `config/tenant/policy.schema.json`, `policy.example.json`, `tenant-policy.mjs`. It is a separate file from the tenant configuration (`docs/TENANT-CONFIG.md`), so that contract is unchanged.

| Setting | Values | Standard |
|---|---|---|
| `features.flashcards`, `diagnostic`, `achievements`, `roadmaps`, `coursePackages`, `exports` | on or off | on |
| `course.passMarkPercent` | 60 to 100 | 80 |
| `course.modulesInOrder` | on or off | on |

- Unknown settings are refused. Backup, restore, deletion and accessibility have no switch.
- **A broken file keeps the last working settings.** A missing, invalid, other tenant's or older-revision file uses the last accepted one (the caller passes it in and stores it). With none, the standard behaviour applies.
- To remove all settings on purpose, publish an empty policy with a higher revision. Deleting the file does not do it.
- A switch hides a feature. It is **not** access control, and it must never delete saved data.

```js
import { effectivePolicy } from './config/tenant/tenant-policy.mjs';
// lastGood: the file kept from the last time source was 'current'
const policy = effectivePolicy(JSON.parse(text), schema, tenantId, lastGood);
```

## Still to do
- **Hookup** in the app, with tests that a change of pass mark does not re-lock a module a learner has already passed, that stars still make sense, and that hidden features keep their data.
- **Role policy templates:** not done. They need server enforcement first.
- A new setting needs `olib-tenant-policy/2`, because older checkers refuse it.

**Rollback:** publish the earlier content with a higher revision. To remove this task, revert its commit; no stored data depends on it.
