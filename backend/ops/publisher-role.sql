-- The database login of registry.js. Run once, as the database owner, after the migrations. It adds
-- releases and course entitlements; it cannot read members, progress or answers. No password here:
-- the person who holds database credentials sets it with \password.
create role olib_ops_publisher login noinherit nosuperuser nobypassrls nocreatedb nocreaterole;
grant app_publisher to olib_ops_publisher;
