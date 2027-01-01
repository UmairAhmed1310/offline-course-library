# Operator command: erasure and retention (API-11)

Tested locally with test data only. Nothing is deployed. Nobody runs this on a schedule yet.

Setup, once: run `login-role.sql` as the database owner and set the password with `\password olib_retention`. Set `PGHOST`, `PGDATABASE`, `PGUSER=olib_retention`, `PGPORT` if needed, and the password in `PGPASSWORD` or the `.pgpass` file. Outside this machine the connection must use TLS with a certificate check. For a provider with its own certificate authority, set `NODE_EXTRA_CA_CERTS` to its file (not tried here; `PGSSLROOTCERT` is not read). The command refuses a login that is a superuser, has another role, or owns or was granted something in this database; it does not check other databases or what is open to every login.

From `backend/`:

    node ops/retention.js erase --tenant <tenant id> --member <member id>            preview
    node ops/retention.js erase --tenant <tenant id> --member <member id> --confirm  erase
    node ops/retention.js erase --file erased.txt --confirm                         one "<tenant> <member>" per line
    node ops/retention.js purge --confirm                                           delete events older than each tenant's setting

- **Preview first.** Without `--confirm` the action runs and is rolled back, so nothing changes and the counts are those a confirmed run would give at that moment, a list being previewed as a whole. A purge preview covers the first 10,000 events only (`more_left`).
- **Erasure cannot be undone** except from a backup. Check the ids: the database holds no names, and the command does not know who the request came from. Verify the request and the person before running it.
- **Keep the list.** After restoring a backup, run `erase --file` with everyone erased since that backup. Keep that list outside the database, with the backups.
- **Exit code:** 0 done, 1 something was not done (see the lines), 2 not understood or could not start. Running again is safe.
- Not covered: copies already exported, backups until they expire, and data on learners' own devices.
