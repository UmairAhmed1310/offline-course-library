# Deployment configuration contract (DEP-01)

**Status: draft v1, 21 Dec 2026. High tier (security): needs review by the owner and the security reviewer before it is called accepted.**
**Nothing reads these variables yet.** The static app has no run-time environment, and `backend/` holds migrations and tests only. This contract and its checker exist so that the first consumers (the hosted API, release tooling, CI) are built against one validated, secret-safe definition instead of inventing their own.

Blueprint source: Phase 7, DEP-01 (P0): *app, runtime and API configuration is environment-driven, validated and secret-safe.* It follows the blueprint rules "configuration before custom code" and "the same artefacts ship across tiers; differences are deployment configuration and operations". The backend threat model rows it supports are AU-2 (no secret in a URL, log or browser), OP-2 (credentials never in the repository, logs or browser bundle; secret scanning in CI) and PK-5 (signing key leak: here, no environment may hold the package signing key at all).

## 1. What this is, and what it is not

- It defines **environment variables**: names, classes, types, which environment requires them, and who may see them.
- It is **not** tenant configuration (branding, roles, policies: CFG-01), **not** feature toggles (CFG-03), **not** provisioning (DEP-03) and **not** a secret store. Where secrets live is an open owner decision (section 10).

## 2. Principles

1. **One artefact, many environments.** The same build runs in `local`, `test`, `preview` and `production`. Only configuration differs.
2. **Validate at start, fail fast.** A process checks its environment once at start and refuses to run when it is invalid. The error names variables and problems, never values.
3. **Names are public, values are not.** The registry (`config/env.registry.json`) holds names and rules only, so it can be public.
4. **No defaults for secrets.** A secret that is missing is an error, never a fallback.
5. **Least privilege.** A process gets only the variables its role needs. The browser gets only `OLIB_PUBLIC_` variables. A secret meant for one role never enters another (the checker enforces this wherever the registry names a role for a secret). The package signing key is not configuration at all (section 5).
6. **Strict outside local.** `preview` and `production` accept only https, exact origins, TLS to the database, and no localhost.

## 3. Environments

| Environment | Use | Differences |
|---|---|---|
| `local` | A developer's machine | `http://localhost` allowed; database TLS not required |
| `test` | Automated tests | Same as `local` |
| `preview` | A pull request or staging copy | Strict. Must not share any secret value with `production` |
| `production` | Real use | Strict. `OLIB_LOG_LEVEL=debug` is refused |

## 4. Classes and names

| Class | Prefix | May appear in | Rule |
|---|---|---|---|
| public | `OLIB_PUBLIC_` | the browser, logs, the repository's example file | never secret; values are checked for credential shapes |
| config | `OLIB_` | the server and its logs | not secret; not sent to the browser |
| secret | `OLIB_SECRET_` | the server's secret store only | never in the repository, logs, errors, URLs or the browser |

The checker refuses a registry where a name that sounds secret (`SECRET`, `TOKEN`, `PASSWORD`, `CREDENTIAL`, `PRIVATE_KEY`, `SIGNING_KEY`, `SESSION_KEY`) is not in the secret class, or where a prefix and a class disagree.

## 5. Variables (version 1)

All variables except the first two are `planned`: they are validated when present but are not required until a consumer is built and the status becomes `active` (or the checker is run with `--include-planned`). One consumer now exists: the API start script (`backend/server/start.js`) applies this registry as consumer `api` and itself requires the issuer, key set address, audience, three database logins and address key in every environment. The registry stays at version 1: the new names are additions, the start script refuses to run if it is given `OLIB_SECRET_DATABASE_URL` (which may be the database owner's connection), and nothing is deployed or stored that needs migrating.

| Name | Class | Kind | Required in | For | Status |
|---|---|---|---|---|---|
| `OLIB_ENV` | config | enum | all | any | active |
| `OLIB_CONFIG_VERSION` | config | int (only 1) | all | any | active |
| `OLIB_PUBLIC_APP_ORIGIN` | public | origin | preview, production | app | planned |
| `OLIB_PUBLIC_API_BASE_URL` | public | url | optional (absent = offline-only mode) | app | planned |
| `OLIB_API_ALLOWED_ORIGINS` | config | origin list | preview, production | api | planned |
| `OLIB_LOG_LEVEL` | config | enum, default `info` | optional | api | planned |
| `OLIB_AUTH_ISSUER_URL` | config | url | optional | api | planned |
| `OLIB_AUTH_CLIENT_ID` | config | string | optional | api | planned |
| `OLIB_LAUNCH_CODE_TTL_SECONDS` | config | int 30 to 600, no default | optional | api | planned |
| `OLIB_AUTH_JWKS_URL` | config | url | preview, production | api | planned |
| `OLIB_AUTH_AUDIENCE` | config | string | preview, production | api | planned |
| `OLIB_API_HOST` | config | string, default `127.0.0.1` | optional | api | planned |
| `OLIB_API_PORT` | config | int 1 to 65535, default 8787 | optional | api | planned |
| `OLIB_API_DB_CA_FILE` | config | string (a file path) | optional | api | planned |
| `OLIB_SECRET_DATABASE_URL` | secret | postgres url | preview, production | api | planned |
| `OLIB_SECRET_DB_IDENTITY_URL` | secret | postgres url | preview, production | api | planned |
| `OLIB_SECRET_DB_REQUEST_URL` | secret | postgres url | preview, production | api | planned |
| `OLIB_SECRET_DB_LIMITER_URL` | secret | postgres url | preview, production | api | planned |
| `OLIB_SECRET_ADDRESS_KEY` | secret | secret string, 32 or more | preview, production | api | planned |
| `OLIB_SECRET_AUTH_CLIENT_SECRET` | secret | secret string, 16 or more | optional | api | planned |
| `OLIB_SECRET_SESSION_KEY` | secret | secret string, 32 or more | preview, production | api | planned |

The sign-in provider and the launch-code lifetime are **owner decisions** that other tasks settle (API-03 and INT-01). The variables are placeholders for those decisions and give no value for either.

**Forbidden variables.** The registry also lists names that must never be set in any environment. The checker fails when one is present, even with an empty value, and never prints it. Today: `OLIB_SECRET_PACKAGE_SIGNING_KEY`, `OLIB_PACKAGE_SIGNING_KEY` and `OLIB_SIGNING_PRIVATE_KEY`. Reason: the owner decided (ADR-0002 section 8, item 5) that the root package signing key lives offline (hardware token or encrypted offline storage) and never in the repository, CI, the browser or a vendor dashboard. The public key is committed with a key id and shipped in the app and the registry, so it is not an environment variable either. The registry rules also refuse any new variable whose name contains `SIGNING_KEY`, `PRIVATE_KEY` or `SIGNING_PRIVATE`; a future need for one is an owner decision and changes this document first.

## 6. Validation rules

- **enum, int, bool, string:** exact match. An integer is a plain whole number (no `+`, no spaces, no leading zero) inside its range. A boolean is `true` or `false`.
- **url:** https only; `http` only for localhost in `local` and `test`; no user name or password; no query; no fragment; no localhost in `preview` or `production`.
- **origin and origin list:** exact `https://host` or `https://host:port`, lower case, no path, no wildcard, no duplicate, at most 50. These are the same rules as the embed protocol's origin check (`embedOrigin`, INT-03); a test keeps the two equal.
- **postgres url:** needs host, user, password and database name; in `preview` and `production` it needs `sslmode=require`, `verify-ca` or `verify-full` and a non-local host; a placeholder password is refused.
- **secret string:** printable characters, no spaces, at least the minimum length, not a placeholder (`changeme`, `your-...`, `example`, one repeated character, a simple sequence), enough different characters.
- **Whole environment:** an unknown `OLIB_` name is an error (with a "did you mean" hint for a typo). A secret's value must not appear inside any non-secret value. No non-secret value may look like a credential (private key block, token shape, password in a URL).

## 7. Secret-safety rules

1. **Not in git.** `.gitignore` ignores `.env*`; the only committed file is `config/env.example`, which holds names and defaults and never real values. A unit test scans every text file in the repository for credential shapes (OP-2). A line may carry the marker `secret-scan-allow` for a documented fake.
2. **Not in output.** Errors, warnings and the report name a variable and a problem, never a value. Parsed secrets are wrapped in `Secret`, which prints as `[secret]` in logs, JSON and the debugger. Call `reveal()` only at the point of use.
3. **Not in the browser.** Only `OLIB_PUBLIC_` variables may reach the app. `publicConfig` returns only those, and only when the whole environment is valid.
4. **Not in URLs** (AU-2). No secret appears in a query string or a path.
5. **Separate per environment.** `sharedSecrets` reports any secret value that `preview` and `production` have in common.
6. **The signing key is in no environment.** It is held offline by the project owner (ADR-0002 section 8, item 5). Its likely names are on the forbidden list, so setting one anywhere, including release tooling and CI, fails the check. The scanner also refuses a private key block in any file.
7. **If a secret leaks, rotate it.** Deleting it from a file or from git history is not enough. The rotation steps belong to the first deployment runbook (not written yet).

## 8. How a consumer uses it

```text
node tools/envcheck.mjs --env production --consumer api
node tools/envcheck.mjs --env preview --consumer api --file .env.preview --include-planned
node tools/envcheck.mjs --example        (prints the text of config/env.example)
node tools/envcheck.mjs --check-registry
```

Exit code 0 means valid, 1 means invalid, 2 means the command was used wrongly. The report lists each variable as `set`, `default`, `unset`, `missing` or `invalid`, and prints no value. A forbidden name in the input fails with `forbidden_variable`, whatever else is wrong. Code can call `validateEnv`, `publicConfig`, `sharedSecrets`, `parseDotenv` and `scanForSecrets` from `tools/envcheck.mjs` directly.

## 9. Versioning and change rules

- `OLIB_CONFIG_VERSION` is `1`. Adding an optional variable, or widening a range, is compatible and keeps version 1.
- Renaming or removing a variable, making an optional one required, or narrowing a range is a new version. Keep the old name working for at least one release, mark it `deprecated_by` in the registry (the checker warns), and write the migration and rollback steps in the change.
- A change to the registry must also regenerate `config/env.example`, update section 5 and keep the tests green. A test fails when any of these drift apart.

## 10. Open decisions and known limits

- **Where secrets live and who holds them.** The ADR says: the hosting platform's secret store, never the repository or the browser, held by one named person at first (open decision 3). Not decided here.
- **Public files.** The site is served from the repository root, so `config/` and `tools/` are downloadable like `docs/`. They hold names and rules, never values. Excluding them from the deployment would be a change to `vercel.json` (a gate file) and is left to the owner.
- **No secret store, no deployment, no run on a real host.** This is a contract and a checker. Nothing here proves a deployed system is configured safely.
- **The scanner is a safety net, not a guarantee.** It looks for a short list of well-known credential shapes. It does not replace a platform secret scanner or review.
- **Not covered:** how the owner signs a package by hand (a release procedure, not configuration), per-tenant settings (CFG-01), provisioning and update flows (DEP-03), disconnected licensing (DEP-06), and the CI step that would run a deployed environment check.
- No security, privacy or compliance claim is made.

## 11. Tests

`test/unit/envcheck.test.js` covers: registry consistency and a mutation of every registry rule, including the forbidden list; every kind with accepted and refused values; origin rules equal to the embed protocol's; whole-environment checks (missing, unknown, typo hint, defaults, planned versus active, consumers); secret safety (a seeded run that checks no secret or invalid value appears in any error, warning, summary, JSON or inspect output); `publicConfig`; shared secrets; dotenv parsing; the scanner's rules and its marker; a scan of every text file in the repository; `.env` hygiene; the example file matching the registry; this document naming exactly the registry's variables; and the command line, including one real process.
