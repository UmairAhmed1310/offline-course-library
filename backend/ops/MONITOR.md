# Operator command: usage, alerts and job records (API-10)

Tested locally with test data only. Nothing is deployed, and nothing runs this on a schedule yet.

Setup, once: run `monitor-role.sql` as the database owner and set the password with `\password olib_ops_monitor`. Set `PGHOST`, `PGDATABASE`, `PGUSER=olib_ops_monitor`, `PGPORT` if needed, and the password in `PGPASSWORD` or the `.pgpass` file. Outside this machine the connection must use TLS with a certificate check. The command refuses a login that is a superuser, has another role, or owns or was granted something in this database.

From `backend/`:

    node ops/monitor.js check                          figures and alerts
    node ops/monitor.js check --db-limit-mb 8192       for a database whose size limit is not 500 MB
    node ops/monitor.js record backup ok               after each backup, ok or failed
    node ops/monitor.js record restore_drill ok        after each restore drill
    node ops/monitor.js record retention_purge ok      after each purge run

- **Exit code of `check`:** 0 no alerts, 1 alerts, 2 the check did not run. Treat 2 as seriously as 1.
- **Nothing is sent.** Whoever schedules the command must pass the output to a person when the code is not 0.
- **Records are what you tell it.** The command does not run or verify a backup. It records the time it was called.
- **Records cannot be changed or removed** by this login. A wrong entry is followed by a correct one.
- A purge that never ran raises no alert.
- Not covered: CDN and cache figures, sync backlog, a dashboard screen, client back-off.

Rollback: remove these files and run `drop role olib_ops_monitor`. No stored data changes.
