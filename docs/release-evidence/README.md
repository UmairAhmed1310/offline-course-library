# Release evidence records

This directory stores one version-pinned smoke record for each release candidate or production release. A template is not evidence that a release was tested or passed.

## Create a record

1. Copy [`run-template.yml`](./run-template.yml) to a new file named `YYYY-MM-DD_<environment>_<short-commit>.yml`.
2. Record the exact deployed URL, source commit and deployment/build identifier before testing.
3. Identify the actual browser, browser version, OS and device used. For automated runs, record the Playwright project and browser version; label emulated profiles as emulation.
4. Run the approved smoke checks against that exact deployment. Record one result per check, with a timestamp and tester.
5. Link sanitized screenshots, traces, logs, CI runs and related findings. Never place learner personal data, access tokens, credentials, cookies or secret-bearing request headers in this repository.
6. Keep unrun checks as `not_run`; use `blocked` when execution was attempted but a documented dependency prevented it. Do not infer a pass from a successful deployment or from another browser.
7. Add evidence-ledger IDs only after a corresponding record exists in `docs/evidence/ledger.yml`. Do not reserve, invent or reuse IDs.

## Result vocabulary

- `pass`: the stated expected result was observed in the recorded environment.
- `fail`: the expected result was not observed; link a finding and evidence.
- `not_run`: no execution was performed.
- `blocked`: execution was attempted but a documented environment/dependency issue prevented it.
- `not_applicable`: the check does not apply; explain why.

The run-level status is not an average. Use `pass` only when every required check passed. Use `fail` if any required check failed, `blocked` if a required check is blocked and no failure is known, and `not_run` if the required run has not been executed. A release can still have a `pass` smoke result with explicitly listed non-blocking limitations, but those limitations must not be hidden.

## Automated vs manual evidence

- CI results prove only the workflows, commit and configured projects shown by the run URL. Record skipped, cancelled and unavailable jobs explicitly; they are not passes.
- Playwright device profiles are emulation, not physical-device evidence.
- A live/deployed smoke run must name the deployed URL and observed commit/build. Local development checks do not prove deployed behavior.
- A successful HTTP response or deployment status alone is not a release smoke pass.
- For a release with no accessible deployment, record the blocker and keep application checks `not_run` or `blocked` as appropriate.

## Related procedures

- [QA baseline](../QA-BASELINE.md) — historical snapshot; do not silently update its old results.
- [QA browser matrix](../QA-BROWSER-MATRIX.md) — target matrix and run-record requirements.
- [Service-worker QA](../QA-SERVICE-WORKER.md) — manual offline/update checks.
- [Storage persistence](../STORAGE-PERSISTENCE.md) — persistence and backup limitations.
- Evidence ledger schema: `docs/evidence/ledger.yml` (introduced separately under BASE-13.N02; it may not yet be present on `main`). Add only real ledger IDs when available.

The release record is a traceable test artifact, not a certification, customer acceptance or learner-outcome claim.
