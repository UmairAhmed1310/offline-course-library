# PKG-21.N01 — Outcome-skill mapping contract

**Status:** design proposal; no application integration or institutional taxonomy records are included.

## Purpose
Define a version-pinned, many-to-many mapping bundle between approved programme/course outcomes, pilot skills, modules, activities and assessment items. The contract follows STR-10.N01: the institution's approved curriculum is authoritative; CS2023 is a reference/crosswalk, not a replacement syllabus. It preserves STR-09.N01's distinction between an outcome/skill label and evidence that a learner achieved it.

No actual UG-001 outcomes, skills or learner records are supplied. Fixture identifiers and evidence references are synthetic.

## Files
- `outcome-skill-mapping.schema.json` — JSON Schema Draft 2020-12.
- `tools/outcome-skill-mapping/validate-bundle.mjs` — semantic checks JSON Schema cannot express (cross-record references, endpoint types, supported relationship pairs, version pinning, stale/deprecated concepts and approval/rights conditions).
- `test/unit/outcome-skill-mapping.test.js` — Node built-in tests.

## Contract summary
A bundle pins one taxonomy ID/version and source snapshots. Concepts have immutable typed IDs, labels, lifecycle status and source references. Mapping records connect typed endpoints and record relationship, rationale, evidence reference, source provenance, author, reviewer decision and dates.

| Relationship | From | To |
|---|---|---|
| `supports` | programme/course outcome | skill |
| `introduces` | module | skill |
| `practises` | activity | skill |
| `assesses` | assessment item | skill or programme/course outcome |

Mappings are many-to-many: a concept may participate in multiple records. Do not store a single flattened skill tag on a course or learner.

## Validation and governance
1. Unknown concept/source references are errors; labels are never fallback matching keys.
2. Endpoint type must match the referenced concept and ID namespace. Duplicate concept/mapping IDs are rejected.
3. Each mapping pins the exact bundle taxonomy version.
4. Deprecated/superseded concepts are invalid new endpoints. Migration must explicitly identify old/new IDs, reason, effective taxonomy version and reviewer decision; no silent redirect.
5. Approved mappings require a reviewer distinct from the author, decision date/rationale and rights reference. Unknown, restricted or permission-required source rights block approval.
6. Draft, needs-revision and rejected records may omit approval-only fields but still require traceable endpoints, rationale and evidence/source references.
7. Mapping approval is not learner achievement, proficiency, credential or assessment result. Learner evidence is a separate STR-09-governed record.
8. AI/string-similarity suggestions are never auto-approved.

## Limitations
JSON Schema validates structure; the semantic validator supplies cross-reference checks. Both are required. This does not provide a database, registry, authentication, append-only audit log, identity proof, migration executor or access control. It cannot prove source authority, legal sufficiency of rights, reviewer qualifications, assessment quality, proficiency or curriculum coverage. The ID namespace and relationship vocabulary remain proposals for product/institutional review.
