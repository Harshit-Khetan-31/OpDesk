-- bootstrap.sql: one-time (and re-runnable) setup of roles, databases and extensions. Task T0.2.
--
-- Run as the PostgreSQL superuser, connected to the "postgres" database, using
-- backend/db/run-bootstrap.ps1 (it reads the passwords from secrets/.env and passes them
-- as environment variables, so no password is written in this file or typed on a command line).
--
-- Re-runnable: roles and databases are only created if missing; passwords and role settings are
-- re-applied every time, so running it again is a safe way to reset a role's password.
--
-- DBMS concepts shown here: authorization (roles, GRANT/REVOKE), least privilege, extensions.

\set ON_ERROR_STOP on

-- Read the three passwords from environment variables (psql 15+ \getenv).
\getenv owner_password OPDESK_OWNER_PASSWORD
\getenv app_password   OPDESK_APP_PASSWORD
\getenv ai_password    OPDESK_AI_PASSWORD

\if :{?owner_password}
\else
  \echo 'ERROR: OPDESK_OWNER_PASSWORD is not set. Run backend/db/run-bootstrap.ps1 instead of this file.'
  \quit
\endif
\if :{?app_password}
\else
  \echo 'ERROR: OPDESK_APP_PASSWORD is not set. Run backend/db/run-bootstrap.ps1 instead of this file.'
  \quit
\endif
\if :{?ai_password}
\else
  \echo 'ERROR: OPDESK_AI_PASSWORD is not set. Run backend/db/run-bootstrap.ps1 instead of this file.'
  \quit
\endif

-- ---------------------------------------------------------------------------------------------
-- 1. Roles
-- ---------------------------------------------------------------------------------------------
-- Create each role only if it does not exist yet (CREATE ROLE has no IF NOT EXISTS).
select 'create role opdesk_owner' where not exists (select 1 from pg_roles where rolname = 'opdesk_owner') \gexec
select 'create role opdesk_app'   where not exists (select 1 from pg_roles where rolname = 'opdesk_app')   \gexec
select 'create role opdesk_ai'    where not exists (select 1 from pg_roles where rolname = 'opdesk_ai')    \gexec

-- opdesk_owner: owns the schema and runs migrations. Never used by the running app.
alter role opdesk_owner with login nosuperuser nocreatedb nocreaterole noreplication nobypassrls
  password :'owner_password';

-- opdesk_app: what the API connects as. NOBYPASSRLS is the key line: Row-Level Security
-- policies always apply to this role, so one clinic can never read another clinic's rows.
alter role opdesk_app with login nosuperuser nocreatedb nocreaterole noreplication nobypassrls
  password :'app_password';

-- opdesk_ai: used only by "Ask OPDesk". Every session is read-only and stops after 3 seconds.
-- (SELECT on the ai_* views is granted later, in the views migration.)
alter role opdesk_ai with login nosuperuser nocreatedb nocreaterole noreplication nobypassrls
  password :'ai_password';
alter role opdesk_ai set default_transaction_read_only = on;
alter role opdesk_ai set statement_timeout = '3s';

-- ---------------------------------------------------------------------------------------------
-- 2. Databases (owned by opdesk_owner)
-- ---------------------------------------------------------------------------------------------
select 'create database opdesk owner opdesk_owner'      where not exists (select 1 from pg_database where datname = 'opdesk')      \gexec
select 'create database opdesk_test owner opdesk_owner' where not exists (select 1 from pg_database where datname = 'opdesk_test') \gexec

-- By default every role may connect to every database. Remove that, then grant connect explicitly.
revoke all on database opdesk      from public;
revoke all on database opdesk_test from public;
grant connect on database opdesk      to opdesk_owner, opdesk_app, opdesk_ai;
grant connect on database opdesk_test to opdesk_owner, opdesk_app;

-- ---------------------------------------------------------------------------------------------
-- 3. Per-database setup: schema permissions and extensions
-- ---------------------------------------------------------------------------------------------
\connect opdesk
-- Nobody except the owner may create objects in the public schema.
revoke create on schema public from public;
create extension if not exists btree_gist;  -- exclusion constraint that blocks double-booking
create extension if not exists pg_trgm;     -- fuzzy patient-name search
create extension if not exists pgcrypto;    -- hashing / random helpers

\connect opdesk_test
revoke create on schema public from public;
create extension if not exists btree_gist;
create extension if not exists pg_trgm;
create extension if not exists pgcrypto;

\connect postgres
\echo 'Bootstrap finished: roles opdesk_owner, opdesk_app, opdesk_ai; databases opdesk, opdesk_test.'
