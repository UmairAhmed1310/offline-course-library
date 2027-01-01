# How changes reach the product

Task STR-07 (blueprint Phase 0). Checked against `main` at `ad553a7` on 30 December 2026. "Not verified" means the setting lives outside this repository and was not seen.

## The five controls the blueprint asks for
| Control | State | Evidence or gap |
|---|---|---|
| Protected `main` | **Not verified** | `CHANGELOG.md` records "PR required, linear history". `main` now contains merge commits, so linear history is not what is happening |
| Preview deployment | **Not verified** | `README.md` says every pull request gets one; the hosting settings were not seen |
| Changelog | In place | `CHANGELOG.md`, one line per task |
| Test gates | **Partly** | See below |
| Decision log | Added by this task | `docs/DECISIONS.md` |

## Test gates
`.github/workflows/ci.yml` runs on pull requests to `main` and on pushes to `main`.

| Job | Runs | Counted by the `Notify` job |
|---|---|---|
| `unit-tests` | root `npm test` | Yes |
| `e2e-tests` | browser tests | Yes |
| `backend-tests` | `backend` tests | **No** |
| `lint` | a placeholder, no linter | Yes |

A failing `backend-tests` job does not fail `Notify`. If `Notify` is the only required check, a backend failure does not block a merge. A fix was prepared under BASE-02 and is not merged.

## Working rules
These are the team's practice; the repository does not enforce them.

1. One task per branch, `feat/<TASK-ID>-<short-name>`, from the latest `main`.
2. Every task has acceptance criteria, passing tests, a changelog line and a rollback step.
3. A change to stored data, package format, API or configuration also has a version, a migration or compatibility rule, and a backup step.
4. Security, storage, importer, deletion and signing changes need the owner and the security reviewer before merge.
5. Changes to `package.json`, `vercel.json`, `sw.js` or `.github/workflows/` (the gate files) need the owner's approval.
6. A decision by the owner or a reviewer is written into `docs/DECISIONS.md` with its date and source.
7. Approvals are currently reported by the owner and written in notes, not recorded as GitHub reviews.

## Releases
A merge to `main` is the release: the host is set to deploy it. There is no release approval step, version tag per release or written rollback drill for the app. The only tag is `v0.1.0-baseline`.

## Open, for the owner
- Verify the branch rule on `main`: pull request required, `Notify` required, no force push.
- Decide who must approve gate files, and whether to add a `CODEOWNERS` file.
- Approve the BASE-02 fix to `Notify`, a gate-file change.
