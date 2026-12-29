# SOR — BASE-03.N03 — blocked

- **Task:** Run Firefox desktop live baseline (Phase 1, Queue B).
- **Task selection:** Automatically selected after BASE-03.N02 in the Implementation Execution & Merge Plan v1.0; owner instructed that “go/move to next task” means proceed without asking approval and finish with a suggested next task.
- **SOR read-first check:** Read the currently available SOR notes on PR #111 and PR #112 branches: `claude_dev_qa01__0001__BASE-03.N01__submitted.md` and `claude_dev_qa01__0002__BASE-03.N02__blocked.md`. No additional SOR notes were visible in those branches. Historical notes from the owner's screenshot remain unavailable in the repository/Drive context; no claim is made that those inaccessible notes were read.
- **Dependencies:** BASE-03.N01 is still open/unmerged (PR #111). BASE-03.N02 is blocked (PR #112). This task is stacked on the N02 branch, which contains the N01 dependency, and does not imply either dependency has merged.
- **Repository:** `UmairAhmed1310/offline-course-library`.
- **Branch:** `feat/BASE-03-N03-firefox-desktop-baseline`.
- **Scope:** Firefox baseline evidence report only. No application code, tests, dependencies, runtime configuration or stored-data changes.
- **Target:** `https://offline-course-library.vercel.app`.
- **Environment:** Debian GNU/Linux 13 (trixie) container; date 2026-12-30.
- **Checks:** `getent hosts offline-course-library.vercel.app` returned no address; `command -v firefox || command -v firefox-esr` returned no executable; `curl -I -L --max-time 12 https://offline-course-library.vercel.app` returned `curl: (6) Could not resolve host: offline-course-library.vercel.app`.
- **Test results:** Firefox absent and DNS unavailable. F01 blocked; F02–F14 not run. P=0, F=0, N=13, B=1. No app revision, screenshot, browser console or app network log captured. No application defect established.
- **Deliverables:** `subtasks/BASE-03-N03-firefox-desktop-baseline/FIREFOX-LIVE-BASELINE.md`, this SOR note, and one Unreleased changelog entry.
- **Limits:** N03 acceptance is not met. Rerun on a desktop runner with working DNS/HTTPS, installed Firefox stable, known deployed commit and disposable profile. Execute F01–F14 independently; do not infer from Chromium.
- **Owner decisions:** None required for this blocker record. An environment with Firefox and outbound network access is required to complete the live baseline.
- **Status row for Git expert:** `BASE-03.N03 | blocked | Firefox desktop live baseline | branch feat/BASE-03-N03-firefox-desktop-baseline (stacked on N02/N01) | 0 live tests; Firefox missing and DNS unavailable | review blocker report; keep blocked pending rerun`.
