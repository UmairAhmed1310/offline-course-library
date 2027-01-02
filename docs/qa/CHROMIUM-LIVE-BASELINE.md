# BASE-03.N02 — Chromium desktop live baseline

**Status:** BLOCKED — live application baseline not executed.  
**Phase:** 1 — Stabilise & offline baseline.  
**Target:** https://offline-course-library.vercel.app  
**Dependency:** BASE-03.N01 (PR #111; currently unmerged). This work is stacked on the N01 branch so the matrix dependency is preserved.

## 1. Outcome

The Chromium runner was identified and its version recorded, but this execution environment could not resolve external hosts. The production URL could not be reached, so no application behavior can be marked pass or fail. This report records the blocker without treating an infrastructure/network failure as an application defect.

## 2. Execution environment

| Field | Observation |
|---|---|
| Run ID | BASE03-CHROMIUM-20261230-01 |
| Target URL | https://offline-course-library.vercel.app |
| Date | 2026-12-30 |
| Runner OS | Debian GNU/Linux 13 (trixie) container |
| Browser | Chromium 144.0.7559.96 |
| Browser mode | Headless CLI |
| Viewport requested | 1440 × 1000 CSS px |
| Network | Outbound DNS resolution unavailable in runner |
| Application revision | Unknown; target could not be reached |
| Tester | Automated execution agent |
| Evidence | Command output recorded below; no page screenshot or app console/network log could be obtained |

This is a container runner, not a Windows desktop workstation. Even if reachable, this environment would not satisfy physical Windows desktop or user-device coverage requirements.

## 3. Access check

Command:

```sh
curl -I -L --max-time 15 https://offline-course-library.vercel.app
```

Observed result:

```text
curl: (6) Could not resolve host: offline-course-library.vercel.app
```

Browser check:

```sh
chromium --headless --no-sandbox --disable-gpu --disable-dev-shm-usage \
  --timeout=12000 \
  --screenshot=production-dns-blocked.png \
  --window-size=1440,1000 \
  https://offline-course-library.vercel.app
```

Chromium binary version was confirmed as `Chromium 144.0.7559.96`. The navigation did not complete within the execution window and no screenshot was produced. Browser startup also emitted expected container DBus warnings; those are runner-environment diagnostics, not application console evidence.

## 4. Test matrix disposition

| Case | Area | Result | Reason |
|---|---|---|---|
| F01 | First load / page rendering | B — BLOCKED | Production host DNS could not resolve |
| F02 | Sample course import | N — NOT RUN | App unavailable |
| F03 | Learning journey / recap | N — NOT RUN | App unavailable |
| F04 | Retry after unsuccessful recap | N — NOT RUN | App unavailable |
| F05 | Persistence across refresh/restart | N — NOT RUN | App unavailable |
| F06 | Warm offline reload and navigation | N — NOT RUN | No online warm-up/cache could be established |
| F07 | Cold offline behavior | N — NOT RUN | App unavailable; not meaningful to classify |
| F08 | Backup creation | N — NOT RUN | App unavailable |
| F09 | Restore into clean profile | N — NOT RUN | App unavailable |
| F10 | Persistent storage permission | N — NOT RUN | App unavailable |
| F11 | Private browsing behavior | N — NOT RUN | App unavailable |
| F12 | Update notice behavior | N — NOT RUN | No known deployed revision or update state |
| F13 | Malformed import handling | N — NOT RUN | App unavailable |
| F14 | Application console/network errors | N — NOT RUN | No page loaded; no application log captured |

**Counts:** P=0, F=0, N=13, B=1. These are not application pass/fail results.

## 5. Defects and findings

No application defect was established. DNS failure is a runner/network access blocker, not evidence that the production service is down. Do not create an application bug from this observation alone.

## 6. Unblocking requirements

A subsequent run needs one of:

1. A runner with working outbound DNS and HTTPS access to the production URL; or
2. An owner-provided, reachable preview URL and confirmation of the deployed commit.

Then rerun F01–F14 using the frozen matrix from BASE-03.N01. Capture actual app revision, browser console/network logs, screenshots, import fixture result, persistence transitions and backup/restore evidence. Do not infer results from historical `docs/QA-BASELINE.md`.

## 7. Acceptance and current limits

- Chromium version pinned and recorded: **yes**.
- Production URL reachability established: **no**.
- Application loaded in Chromium: **no**.
- Live QA cases executed: **0**.
- Screenshots / application logs: **not available**.
- BASE-03.N02 acceptance: **not met; blocked**.
- Phase 1 gate: remains open.

This report is an honest blocker handoff, not completion of the live baseline.
