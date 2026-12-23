# Tenant configuration: `olib-tenant-config/1`

**Task:** CFG-01 · **Status:** draft, not reviewed. **Nothing in the app reads this yet.**

| File | Purpose |
|---|---|
| `config/tenant/tenant-config.schema.json` | The rules and defaults (single source) |
| `config/tenant/tenant-config.mjs` | `validate`, `resolve`, `migrate`, `rollback`. Pure, no dependencies |
| `config/tenant/example.json` | A fictional tenant |

## Fields
`schema`, `revision` and `product.name` are required. Everything else has a default in the schema: `product.attribution` (true), `locale.language` (`en`), `locale.timeZone` (`UTC`), `branding.primaryColor` (`#1f5fbf`), `branding.logo` (none), `features.practiceTests`, `features.categories`, `features.roadmaps` (all true), `policy.passPercent` (80), `embed.allowedOrigins` (empty, so no site may embed).

The field list and defaults are a proposal. CFG-02 (branding) and CFG-03 (features and policy) may extend them.

## Rules
- **Unknown fields are refused** at every level. A field whose name looks like a secret is reported as `secret`. Error messages never repeat a given value. An unknown field's name is shown only when it is at most 40 letters, digits, `_`, `$` or `-`. At most 50 errors are returned. This check looks at names only, so it does not find a secret typed into a known field.
- **There is no tenant ID in the file.** The server must derive tenant scope from the signed-in user.
- The file may be served publicly. Never put a secret or personal data in it.
- `primaryColor` needs a contrast of at least 4.5:1 with white text. Dark-theme contrast is not checked.
- `logo` is a relative path under `assets/`, never a web address. An SVG logo is not safety-checked here; CFG-02 must do that before showing it.
- `allowedOrigins` holds exact `https` origins as a browser writes them: lower case, no wildcard, no path, no `:443`, ports 1 to 65535, host at most 253 characters. IP addresses, `localhost` and non-ASCII host names (use punycode, though a punycode top-level domain is not accepted yet) are refused.
- Text lengths count Unicode characters (code points), as JSON Schema does.
- Not limited here: the size of the file. The caller must limit it before parsing.
- `timeZone` is checked for shape only, not against the list of real zones.

## Versions, migration, rollback
- A change that old readers would refuse, including **any new field**, needs a new version number and a step in the migration chain.
- A file from a newer version is refused. Version 1 is the first, so no migration step exists yet.
- `migrate` never changes its input. Keep the original: it is the way back.
- `rollback` does not migrate. Once a version 2 exists, a version 1 revision is refused until rollback and `migrate` are combined.
- Revisions are never edited. `rollback(history, n, schema)` returns a new revision with the content of revision `n`; the caller stores it.
- To remove this task: revert its commit. No stored data, API or app behaviour depends on it.

## Use
```js
import { resolve } from './config/tenant/tenant-config.mjs';
const { ok, errors, config } = resolve(JSON.parse(text), schema);
```
