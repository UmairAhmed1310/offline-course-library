# BASE-01 — Secrets and repository hygiene

## Scope of this handoff

This change tightens the repository's local ignore rules. It does **not** prove that the Git history is free of credentials, that GitHub Actions secrets are configured safely, or that any previously committed secret has been revoked.

## Changes

- Ignore `.env` and `.env.*` local environment files while allowing clearly named `.env.example` templates.
- Ignore local `.npmrc` credential/config files while allowing `.npmrc.example`.
- Ignore common private-key and certificate-container file extensions and conventional SSH private-key filenames.
- Add regression tests using `git check-ignore --no-index` so the checks do not require adding test files to the index.

## Security limits

`.gitignore` only affects untracked files. It does not remove a file already committed, prevent `git add -f`, scan history, or revoke a credential. If a real credential was ever committed, treat it as exposed: revoke/rotate it with its provider, then coordinate any history cleanup with the repository owner. Do not paste the credential into an issue, chat, test, or report.

This review used the public repository's visible root listing, `.gitignore`, `package.json`, and CI workflow. It did not access GitHub Actions secret values, private repository settings, or the complete SOR folder. No claim is made that a full secret scan or historical scan has passed.

## Acceptance checks

- `.env`, `.env.local`, `.env.production` are ignored.
- `.env.example` and `.env.test.example` remain trackable.
- Common private-key/container files are ignored.
- `.npmrc` is ignored while `.npmrc.example` remains trackable.
- Run the new test through the normal root test suite.
- Run a dedicated repository secret scanner and review historical findings before declaring the repository clean.
