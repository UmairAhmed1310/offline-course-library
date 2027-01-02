# BASE-14.N01 — Cross-browser visual and interaction regression evidence

**Status:** Protocol proposal; no screenshot baseline or browser result created by this delivery.  
**Scope:** Phase 1 / BASE-14. This protocol complements the functional/live QA matrix; it does not replace it.

## 1. Current automation boundary

The current Playwright configuration defines four projects: `chromium`, `webkit`, `mobile-chrome` (Pixel 5 emulation) and `mobile-safari` (iPhone 12 emulation). Its default screenshot mode is `only-on-failure`. The current CI workflow uploads the Playwright report only when the E2E job fails, with seven-day retention.

Existing E2E files include `app.test.js`, `course-cards.test.js`, `feedback.test.js`, `a11y.test.js` and `budgets.test.js`. Their presence is not proof that a full visual baseline exists. WebKit and mobile projects are automated emulation, not physical Safari/iPhone/Android evidence. The current CI workflow installs Chromium and WebKit; check runner/browser availability before treating every configured project as exercised in CI.

## 2. Required capture set

Use a small stable set of views rather than capturing every test step. Keep each screenshot tied to a deterministic check ID.

| Check ID | View/state | Viewport | Theme | Required interaction checkpoint |
|---|---|---:|---|---|
| VIS-01 | Library with sample course imported | 1280×800 | Light | Initial render; course card and primary navigation visible |
| VIS-02 | Library with sample course imported | 360×800 | Light | Mobile layout; no page-level horizontal overflow |
| VIS-03 | Library with sample course imported | 768×900 | Dark | Tablet layout and contrast review |
| VIS-04 | Course reader, first lesson | 1280×800 | Light | Open course; heading, content and controls visible |
| VIS-05 | Course reader, first lesson | 360×800 | Dark | Reader reflow and touch target visibility |
| VIS-06 | Practice/recap question | 1280×800 | Light | Before answer and after feedback, as separate captures |
| VIS-07 | Feedback/result state | 360×800 | Light | Submitted answer, feedback and next action |
| VIS-08 | Backup screen | 1280×800 | Dark | Backup controls and status/error messaging |
| VIS-09 | Import validation result | 1280×800 | Light | Valid and invalid fixture results; no real learner data |

If a view or theme is not supported by the app at execution time, record NOT_APPLICABLE with a reason; do not silently omit it. A project/viewport combination is a capture target only if the runner actually executes it.

## 3. Determinism rules

Before capturing:
- Use repository fixtures only (for example, the sample course); never use real learner data.
- Start from a fresh browser context and a known profile state.
- Fix viewport, device scale factor, locale, timezone, colour scheme and reduced-motion preference.
- Wait for fonts and images to settle; disable or freeze animations and transitions for capture.
- Avoid timestamps, random identifiers, rotating content and other dynamic regions. Mask a region only when the mask is documented and does not hide a meaningful UI regression.
- Use stable test selectors and assert the page is in the intended state before taking a screenshot.
- Capture both sides of a meaningful state transition (e.g. unanswered → feedback) with separate check IDs.
- Do not change a baseline simply to make a failing comparison green.

## 4. Artifact naming and metadata

Recommended artifact layout for each CI run:

```text
artifacts/visual-regression/
  <commit-sha>/
    <project>/
      <check-id>__<width>x<height>__<theme>.png
    manifest.json
```

The manifest must record:
- run ID, workflow/run URL, commit SHA and branch/PR;
- UTC timestamp;
- Playwright version and project name;
- browser engine and exact browser version;
- emulated device descriptor or physical device model/OS (label which);
- viewport, device scale factor, theme, locale and reduced-motion setting;
- check ID, fixture/version and interaction state;
- screenshot path and checksum;
- baseline identifier, comparison result and any approved mask;
- finding ID and reviewer decision when a difference is accepted or deferred.

Example filename: `VIS-05__mobile-safari__360x800__dark.png`. The filename is not a substitute for the manifest.

## 5. Comparison and triage

- Compare only like-for-like project, viewport, theme, device scale factor and fixture.
- Treat any unexpected layout shift, clipped content, hidden control, overlap, unreadable text, changed focus indicator or lost feedback as a failure requiring triage.
- Pixel-diff thresholds must be calibrated against repeat runs before adoption. Do not choose a permissive threshold merely to suppress noise.
- Review differences visually. A pixel-diff pass does not prove keyboard, touch, semantics or screen-reader correctness.
- Classify each difference as product regression, intended change, environment noise or baseline defect. Record rationale and a finding link.
- Update a baseline only with an identified intended change, reviewer approval and retained before/after evidence.
- A screenshot comparison must not be used as a substitute for functional assertions or accessibility checks.

## 6. Evidence maturity and coverage labels

Use the project's evidence maturity vocabulary:
- **D — Designed:** this protocol and planned checks.
- **I — Fixture-Implemented:** deterministic tests/capture code exists and is reviewed.
- **V — Verified:** a named CI run produced the artefacts on the stated project and environment.
- **A — Accepted:** the reviewer accepted the evidence for the stated scope.
- **O — Outcome-Evidenced:** supported by observed learner/staff outcomes.

Label evidence explicitly:
- Playwright Chromium/WebKit: automated desktop browser evidence.
- Pixel 5/iPhone 12 projects: emulated mobile evidence only.
- Physical Firefox, Safari, iOS and Android: manual device evidence, separately recorded.
- Keyboard, zoom and screen reader: separate interaction/accessibility evidence; screenshots alone are insufficient.

## 7. Relationship to existing records

- `docs/qa/QA-BASELINE-MATRIX.md` (BASE-03.N01) defines the live QA journey and target/device record.
- `docs/QA-BROWSER-MATRIX.md` remains the manual device checklist.
- `docs/QA-SCREEN-READER.md` remains the manual assistive-technology checklist.
- `docs/release-evidence/run-template.yml` (where present in the application repository) records release identity and summary evidence.
- `docs/evidence/ledger.yml` is the canonical evidence ledger. Add an EV record only after a real run exists; do not create placeholder EV IDs.

This protocol defines the visual/interaction capture supplement. It does not edit or supersede those records.

## 8. Completion criteria for BASE-14

BASE-14 must not be marked complete until:
1. The agreed stable capture set is implemented in the test suite and exercised by CI.
2. Artifacts are retained for successful as well as failed runs for an agreed retention period, with commit/project metadata.
3. At least one baseline and comparison run are reviewed; known differences have findings or accepted rationale.
4. Manual physical-device, keyboard/touch, zoom and screen-reader gaps are separately recorded rather than inferred from emulation.
5. The evidence ledger contains only records backed by actual runs.

**Current status after this delivery:** D (Designed) only. No CI workflow, Playwright config, test or screenshot file was changed; no V-level evidence is claimed.
