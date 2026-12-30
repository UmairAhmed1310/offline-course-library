# Branch and preview workflow (BASE-02)

**Status:** implementation handoff for the existing GitHub Actions and Vercel setup. The repository changes below are testable; GitHub repository settings and the Vercel project integration still require owner-side verification.

## 1. Branch model

- `main` is the production branch. Do not work directly on it.
- Start each task branch from the latest `main`.
- Use `feat/<TASK-ID>-<short-name>` for feature work, for example `feat/BASE-02-branch-preview-workflow`.
- Keep one independently reviewable task in each pull request.
- Open the pull request against `main`; describe the change, tests, data or migration impact, rollback and any review tier.
- Update the branch from `main` before merge when GitHub reports it is behind. Resolve conflicts on the task branch, not on `main`.

## 2. Automated checks

`.github/workflows/ci.yml` runs for pull requests targeting `main` and pushes to `main`.

The `Notify` job is the aggregate gate. It must wait for and fail when any of these jobs is not successful:

1. `unit-tests` — root `npm test`;
2. `e2e-tests` — Playwright browser tests;
3. `backend-tests` — `cd backend && npm test`;
4. `lint` — currently a placeholder that only prints that no linter is configured.

A successful `Notify` result means those jobs reported success; it does not mean a real linter ran. The workflow change makes backend test failure visible through the aggregate gate. It does not itself make `Notify` a required GitHub status check.

## 3. Preview and production flow

The intended deployment flow is:

1. A pull request targeting `main` receives a Vercel preview deployment through the Vercel-GitHub integration.
2. Reviewers inspect the preview URL and check the changed journey without using production data.
3. Merge only after required CI checks pass and the required human reviews are complete.
4. A merge to `main` triggers the Vercel production deployment.
5. Verify the production deployment and retain the deployment URL in the release record.

This repository does not contain Vercel credentials or a deployment workflow. Preview and production deployment are Vercel-managed, not performed by the GitHub Actions workflow. Do not add `vercel --prod`, deployment tokens or secrets to this repository's CI.

## 4. Owner-side GitHub settings to verify

In **Settings → Rules → Rulesets** (or the repository's branch protection settings), verify a rule targeting `main` with:

- changes must enter through a pull request;
- required status check: `Notify` (select the exact check name shown after a successful workflow run);
- force pushes and branch deletion disabled;
- administrators/bypass actors limited to the minimum necessary.

For high-tier security, storage, importer, deletion or signing changes, retain the separate owner and security-reviewer approval requirement. Do not treat a green CI run as a substitute for those reviews.

The GitHub API inspection for this handoff did not conclusively establish the effective ruleset configuration. The owner or GitHub expert must verify it in repository settings; this document does not claim that protection has been enabled.

## 5. Owner-side Vercel settings to verify

In the Vercel project linked to this repository, verify:

- the correct GitHub repository is connected;
- `main` is the production branch;
- pull-request deployments create preview deployments;
- merges to `main` create production deployments;
- no paid feature or paid hosting plan is required for the current workflow;
- preview and production environment variables are separated, and no production secret is exposed to preview deployments.

Do not put deployment tokens, environment values or private URLs in this document or in Git.

## 6. Acceptance criteria

- Pull requests targeting `main` trigger the repository CI workflow.
- `Notify` waits for and checks unit, browser, backend and placeholder lint jobs.
- The documented branch naming, PR target and preview-to-production sequence match the repository workflow.
- Owner-side GitHub ruleset and Vercel integration checks are recorded separately; they are not claimed complete by this code change.

## 7. Rollback

Revert the `Notify` dependency/condition change and this documentation/test addition. No application data, package format, database schema, deployment secret or runtime configuration changes. A rollback does not undo a deployment already made by Vercel; use Vercel's deployment rollback controls if a production deployment itself must be reversed.
