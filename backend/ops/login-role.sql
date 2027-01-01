-- The database login of the operator command in retention.js. Run once, as the database owner, after
-- the migrations. It can delete learners' data: never give it to the HTTP server. No password here:
-- the person who holds database credentials sets it with \password.
create role olib_retention login noinherit nosuperuser nobypassrls nocreatedb nocreaterole;
grant app_retention to olib_retention;
