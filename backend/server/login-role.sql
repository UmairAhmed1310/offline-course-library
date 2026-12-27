-- The three database logins the HTTP server uses, one per server role (backend/auth/README.md: one
-- login must never be able to act as both the identity and the request role). Run once, as the
-- database owner, after the migrations. No passwords here: the person who holds database credentials
-- sets each one with \password and puts it in the secret store. noinherit: a login has no power
-- until the code switches role.
create role olib_identity login noinherit nosuperuser nobypassrls nocreatedb nocreaterole;
create role olib_request login noinherit nosuperuser nobypassrls nocreatedb nocreaterole;
create role olib_limiter login noinherit nosuperuser nobypassrls nocreatedb nocreaterole;
grant app_identity to olib_identity;
grant app_request to olib_request;
grant app_limiter to olib_limiter;
