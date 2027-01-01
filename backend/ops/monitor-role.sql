-- The database login of monitor.js. Run once, as the database owner, after the migrations. It reads
-- usage totals and adds job records; it cannot read learners' identity, items or answers. No password
-- here: the person who holds database credentials sets it with \password.
create role olib_ops_monitor login noinherit nosuperuser nobypassrls nocreatedb nocreaterole;
grant app_monitor to olib_ops_monitor;
