# Tenant policy: `olib-tenant-policy/1`

**Task:** CFG-03, part 1 · **Status:** proposed, not reviewed. **The app does not read it**, so setting a value changes nothing for learners yet.

Files: `config/tenant/policy.schema.json`, `policy.example.json`, `tenant-policy.mjs`. It is a separate file from the tenant configuration (`docs/TENANT-CONFIG.md`), so that contract is unchanged.

| Setting | Values | Standard |
|---|---|---|
| `features.flashcards`, `diagnostic`, `achievements`, `roadmaps`, `coursePackages`, `exports` | on or off | on |
| `course.passMarkPercent` | 60 to 100 | 80 |
| `course.modulesInOrder` | on or off | on |

- Unknown settings are refused. Backup, restore, deletion and accessibility have no switch.
- A missing, invalid or other tenant's policy gives the standard behaviour and an error. **So a broken file turns switched-off features back on.** The hookup must decide whether to keep the last good copy instead.
- A switch hides a feature. It is **not** access control, and it must never delete saved data.

```js
import { effectivePolicy } from './config/tenant/tenant-policy.mjs';
const policy = effectivePolicy(JSON.parse(text), schema, tenantId);
```

## Still to do
- **Hookup** in the app, with tests that a change of pass mark does not re-lock a module a learner has already passed, that stars still make sense, and that hidden features keep their data.
- **Role policy templates:** not done. They need server enforcement first.
- A new setting needs `olib-tenant-policy/2`, because older checkers refuse it.

**Rollback:** publish the earlier content with a higher revision. To remove this task, revert its commit; no stored data depends on it.
