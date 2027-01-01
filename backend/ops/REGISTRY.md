# Package registry command (API-05)

Publishes signed course releases and says which tenants may download which course. It never signs and
never needs a private key (ADR-0004). Not deployed anywhere.

## Set up once
1. Apply migration `0018_package_registry.up.sql`.
2. As the database owner run `publisher-role.sql`, then set the password with `\password olib_ops_publisher`.
3. Set `PGHOST`, `PGDATABASE`, `PGUSER=olib_ops_publisher` (password in `PGPASSWORD` or `.pgpass`).

## Use
    node ops/registry.js publish release.json manifest.json keyring.json
    node ops/registry.js grant <tenant-id> <course-id>
    node ops/registry.js revoke <tenant-id> <course-id>

`release.json` is the signed envelope from the signing-key owner. `keyring.json` holds PUBLIC keys only.
Exit codes: 0 done, 1 refused (nothing changed), 2 it did not happen.

## Rules
- A new release of a course needs a higher `sequence`. Publishing the same statement again changes nothing.
- Withdraw with a signed statement of status `withdrawn` and a higher sequence. Releases below it are no
  longer served. Publishing a later `current` release restores the course, for that release and newer ones.
- Releases are never edited or deleted.
- Revoking a course stops downloads. It does not remove copies already on devices.

## Limits
- The database does not check signatures. Whoever holds this login can add a row that is not properly
  signed, so every client must verify signature and hashes itself.
- The keyring is whatever file the operator passes. Use the reviewed one.
- Only the signed statement and the manifest are stored. Asset files and object storage are not built.
- A course can be assigned only when its release is published, current and granted (migration 0019). Withdrawing or revoking does not remove assignments already made.
- `course_entitlements` is not part of the tenant export yet.
