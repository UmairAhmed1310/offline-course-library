# Extension contract: `olib-extension/1`

**Task:** CFG-05 · **Status:** approved by the owner (reported 26 December 2026), **not wired**. Nothing loads, installs or runs an extension. There is no registry, API, database table or screen.

| File | Purpose |
|---|---|
| `config/extensions/extension.schema.json` | Manifest rules (JSON Schema 2020-12) |
| `config/extensions/extension-contract.mjs` | Pure checks: manifest, activation, grants, state changes, diagnostic records |
| `config/extensions/example.json` | A fictional manifest (its digest is all zeros and matches nothing) |

The schema alone is not enough: the cross-field rules below are only in the module.

## Declarative only
A manifest describes an extension and asks for capabilities. It has no field for code, a script or a URL to load. Running third-party code would need a new contract version, an isolation design, a threat model and the owner's approval. The contract is separate from `olib-package`, `olib-activity`, `olib-sim`, `olib-embed` and `olib-diagnostic`, and changes none of them.

## Categories and permissions
| Category | Entry points | May request |
|---|---|---|
| `adapter` | `import-adapter`, `export-adapter` | `course.content.read`, `course.content.export`, `report.read`, `report.export`, `tenant.settings.read`, `network.request`, `file.import`, `file.export` |
| `renderer` | `activity-renderer` | `activity.read`, `activity.response.submit`, `course.content.read` |
| `workflow` | `workflow-step` | `course.content.read`, `course.content.export`, `report.read`, `report.export`, `file.import`, `file.export` |

Refused in this version, for everyone: `tenant.settings.write`, `learner.record.read`, `learner.record.write`, and any unknown name. A manifest never gives access to tokens, passwords, keys, secrets, browser storage, databases, the file system, the page, or another tenant's data.

**Requested is not granted.** A grant is what was requested, **and** approved by the platform, **and** enabled by the tenant. The future host must check the grant at the moment of each operation, take tenant and user from its own sign-in, and refuse when it cannot tell. Hiding a button is not a permission check.

## Cross-field rules
- A permission that reads, submits or exports data needs a matching `data_access` entry, and no entry may lack a permission.
- `network_access.required`, the `network.request` permission and a non-empty destination list go together. Destinations are exact host names: no wildcard, path, port or IP address. Only adapters may use the network.
- `host_api` is a range: `min_version` included, `below_version` excluded.
- Dependencies name one exact version each. No ranges, no self-dependency, no id twice.
- Unknown fields are refused at every level. Errors carry a path and a code, never a given value.

## Refused examples
| Change to the example | Result |
|---|---|
| Add `"approved": true` | `$.approved:unknown_field` |
| Add `learner.record.write` | `not_allowed` |
| A renderer asks for `file.export` | `not_for_category` |
| Add `entry_points[0].src` | `unknown_field` (no executable entry points) |
| `version: "1.x"` | `format` |
| Remove `integrity` | `$.integrity:missing` |

## States
One state per released version, set by the platform. **Whether a tenant has enabled it is a separate yes/no.** A version with a changed artifact is a new release with a new version number.

```mermaid
stateDiagram-v2
  draft --> submitted
  submitted --> draft
  submitted --> approved
  submitted --> rejected
  approved --> suspended
  approved --> deprecated
  approved --> revoked
  suspended --> approved
  suspended --> revoked
  deprecated --> suspended
  deprecated --> revoked
  revoked --> removed
```

`rejected` and `removed` are final. A revoked release is never approved again: publish a new one. The earlier draft had an `enabled` state; it is replaced by the separate tenant decision.

## Activation: compatibility and failure
`checkActivation` takes only facts the host already holds. It refuses with one reason: `invalid_manifest` (also an unknown contract), `host_version_unknown`, `host_incompatible`, `not_approved`, `not_enabled_for_tenant`, `integrity` or `dependency`. Only `approved` and `deprecated` releases may activate. Whether a deprecated release may be **newly** enabled is for the enablement step to refuse; it is not built. The caller must list as usable only dependencies that pass these same checks; circles are not detected here.

A future runtime must also: limit time and resources; keep a failure inside the extension; show the host's `fallback_text` where there is one, else a clear "not available" message; never mark an unfinished operation as done, drop a learner's answer or retry a non-repeatable operation; and allow disabling without damaging or deleting core data. **None of this is built or tested.**

## Offline and revocation
An extension states whether it works offline. An offline device cannot learn of a revocation until it connects. **Decided:** an offline device may keep using an extension for at most 7 days since it last confirmed the approval with the server; after that it stops until it reconnects. **This limit is not built.** A device clock can be changed, so it is not a security guarantee.

## Logs and audit
Diagnostics keep only the fields of `diagnosticRecord`; free text is dropped. This is a filter on format, not a secret detector: the caller must not put personal data into an allowed field. A future audit must record approval, rejection, enablement, permission change, suspension, revocation, integrity failure and refused capability, with actor, extension, tenant where relevant, time and outcome.

## Before approval (reviewer checklist)
- [ ] Publisher, source and release artifact match; the digest was computed by the platform
- [ ] Every permission and destination is needed; data categories and privacy impact are acceptable
- [ ] Licence, third-party notices and IP classification (CFG-09) are recorded
- [ ] Offline behaviour, fallback, disabling and recovery are described and tried
- [ ] The author did not approve their own high-risk extension

## Threats
| Threat | Answer here | Still open |
|---|---|---|
| Malicious publisher | Deny by default, no code, review | Publisher identity check |
| Changed artifact | Digest compared with the approved one | A digest is not a signature |
| Tenant escape, confused deputy | No tenant field in a manifest; host derives context | Enforcement is not built |
| Data exfiltration | Exact destinations, no learner records | Network enforcement is not built |
| Resource exhaustion | List and length limits, 50-error cap | Runtime limits; limit file size before parsing |
| Unsafe fallback | Two fallback types, neither runs code | Screen behaviour not built |
| Log leakage | Field allow list | Audit storage not built |
| Revocation on offline devices | 7-day limit decided | Not built |

## Version and rollback
Any change that an older checker would refuse, including a new field or permission, needs `olib-extension/2`. No stored data exists, so there is no migration. To remove this task, revert its commit.

## Owner decisions (accepted)
1. Declarative only: **yes**.
2. Learner records: **no extension may read or write them**.
3. Who approves for the platform: **the owner, with the security reviewer**. Who enables for a tenant: **that tenant's admin**.
4. A reviewed allow list, **no marketplace or registry service**.
5. Offline use of a revoked extension: **at most 7 days** since the last confirmation.
