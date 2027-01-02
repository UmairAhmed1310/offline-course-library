# BASE-03.N03 — Firefox desktop live baseline

**Status:** BLOCKED — Firefox live baseline could not be executed in this runner.  
**Phase:** 1 — Stabilise & offline baseline.  
**Target:** https://offline-course-library.vercel.app  
**Dependency:** BASE-03.N01 (PR #111; not merged at time of execution). This task branch is stacked on the existing BASE-03.N02 handoff branch to preserve the dependency chain.

## 1. Outcome

The requested Firefox desktop baseline was attempted as an environment-readiness check. Two independent prerequisites are missing:

1. The production host cannot be resolved from this execution environment.
2. No Firefox or Firefox ESR executable is installed in the runner.

Consequently, no browser session reached the application and no application behavior was tested. This is an execution-environment blocker, not an application defect. No pass/fail result is inferred from Chromium or another browser.

## 2. Execution environment

| Field | Observation |
|---|---|
| Run ID | BASE03-FIREFOX-20261230-01 |
| Target URL | https://offline-course-library.vercel.app |
| Date | 2026-12-30 |
| Runner OS | Debian GNU/Linux 13 (trixie) container |
| Firefox | Not installed; neither `firefox` nor `firefox-esr` executable found |
| Network | Outbound DNS resolution unavailable |
| Application revision | Unknown; target could not be reached |
| Tester | Automated execution agent |
| Evidence | Shell command output; no page screenshot, browser console, or application network log |

This is not a physical desktop device and cannot establish a real Firefox desktop device/OS combination. A valid rerun must use a supported desktop runner with a recorded OS and exact Firefox version.

## 3. Access and browser availability checks

Commands:

```sh
getent hosts offline-course-library.vercel.app
command -v firefox || command -v firefox-esr
curl -I -L --max-time 12 https://offline-course-library.vercel.app
```

Observed:

- DNS lookup returned no address.
- Firefox executable lookup returned no path.
- HTTPS request failed with:

```text
curl: (6) Could not resolve host: offline-course-library.vercel.app
```

No attempt was made to install Firefox because package downloads would require the unavailable network. No browser navigation or screenshot was claimed.

## 4. Test matrix disposition

The frozen matrix in `subtasks/BASE-03-N01-freeze-qa-matrix/QA-BASELINE-MATRIX.md` is the authority for cases and evidence. Since Firefox could not launch or reach the application, the disposition is:

| Case | Area | Result | Reason |
|---|---|---|---|
| F01 | First load / page rendering | B — BLOCKED | Firefox absent and production host DNS unavailable |
| F02 | Sample course import | N — NOT RUN | App unavailable |
| F03 | Learning journey / recap | N — NOT RUN | App unavailable |
| F04 | Retry after unsuccessful recap | N — NOT RUN | App unavailable |
| F05 | Persistence across refresh/restart | N — NOT RUN | App unavailable |
| F06 | Warm offline reload and navigation | N — NOT RUN | No online warm-up/cache could be established |
| F07 | Cold offline behavior | N — NOT RUN | No browser/app session available |
| F08 | Backup creation | N — NOT RUN | App unavailable |
| F09 | Restore into clean profile | N — NOT RUN | App unavailable |
| F10 | Persistent storage permission | N — NOT RUN | Firefox unavailable |
| F11 | Private browsing behavior | N — NOT RUN | Firefox unavailable |
| F12 | Update notice behavior | N — NOT RUN | App unavailable |
| F13 | Malformed package handling | N — NOT RUN | App unavailable |
| F14 | Console and network inspection | N — NOT RUN | No browser session or application request available |

**Counts:** P=0, F=0, N=13, B=1. These are execution dispositions, not product quality results. No application defect was established and no P0/P1 assessment was possible.

## 5. Unblock and rerun requirements

A downstream runner/operator must provide:

1. A desktop runner with outbound DNS and HTTPS access to the exact production or approved preview URL.
2. Firefox stable installed; record the exact version and desktop OS/build.
3. The exact deployed commit SHA associated with the URL.
4. A disposable browser profile and synthetic sample course fixture.
5. Evidence storage for sanitized screenshots, console/network logs and the test run record.

Then rerun F01–F14 independently in Firefox using the frozen matrix. Record every case as P/F/N/B with evidence. Do not reuse Chromium results. If a case fails, record reproduction steps, severity, affected Firefox version and a linked finding/issue.

## 6. Completion status

BASE-03.N03 acceptance is **not met**. This report only records the blocker and a reproducible rerun checklist. The Phase 1 gate remains open. Do not mark the task merged/complete as evidence of a successful Firefox baseline.

