# Apply instructions — BASE-03.N01

- Repository: `UmairAhmed1310/offline-course-library`
- Base: `main` at `ad553a7255747175f46a278472230252c74debd5`
- Branch: `feat/BASE-03-N01-freeze-qa-matrix`
- Scope: documentation-only; no runtime, test, dependency, configuration or stored-data changes.

## Files

| Deliverable | Repository path |
|---|---|
| QA matrix | `subtasks/BASE-03-N01-freeze-qa-matrix/QA-BASELINE-MATRIX.md` |
| Apply instructions | `subtasks/BASE-03-N01-freeze-qa-matrix/APPLY-INSTRUCTIONS.md` |
| SOR note | `sor/claude_dev_qa01__0001__BASE-03.N01__submitted.md` |

## Changelog

Add under `[Unreleased]` → `### Added`:

`- BASE-03.N01: freeze the live QA baseline matrix, browser/device coverage, viewport and accessibility checks, evidence rules and result vocabulary. Documentation only; no live QA run is claimed.`

## Validation

- Documentation-only consistency review; no code or test behavior changed.
- Automated test count: 0 applicable.
- Live QA: not performed; downstream BASE-03.N02–N05 are responsible.

## Merge handoff

One focused PR from `feat/BASE-03-N01-freeze-qa-matrix` to `main`. Review against the existing QA baseline, browser matrix, screen-reader and service-worker procedures. Git expert to review and merge; do not mark the subtask merged before merge.
