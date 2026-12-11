-- neon-bootstrap.sql: the Neon version of bootstrap.sql (roles, database, extensions). docs/DEPLOY.md step 1.
-- Run only through backend/db/neon-setup.ps1, connected as Neon's own admin role (neondb_owner).
-- Differences from bootstrap.sql: Neon gives no superuser, so the role attributes are left at their safe
-- defaults (NOSUPERUSER, NOBYPASSRLS ...) instead of being set explicitly, there is no opdesk_test database,
-- and the admin role joins opdesk_owner so it may create a database owned by it (PostgreSQL 16+ rule).

\set ON_ERROR_STOP on
\getenv owner_password OPDESK_OWNER_PASSWORD
\getenv app_password   OPDESK_APP_PASSWORD
\getenv ai_password    OPDESK_AI_PASSWORD

select 'create role opdesk_owner login' where not exists (select 1 from pg_roles where rolname = 'opdesk_owner') \gexec
select 'create role opdesk_app login'   where not exists (select 1 from pg_roles where rolname = 'opdesk_app')   \gexec
select 'create role opdesk_ai login'    where not exists (select 1 from pg_roles where rolname = 'opdesk_ai')    \gexec

alter role opdesk_owner with login password :'owner_password';
alter role opdesk_app   with login password :'app_password';
alter role opdesk_ai    with login password :'ai_password';
alter role opdesk_ai set default_transaction_read_only = on;
alter role opdesk_ai set statement_timeout = '3s';

grant opdesk_owner to current_user;

select 'create database opdesk owner opdesk_owner' where not exists (select 1 from pg_database where datname = 'opdesk') \gexec
revoke all on database opdesk from public;
grant connect on database opdesk to opdesk_owner, opdesk_app, opdesk_ai;

\connect opdesk
create extension if not exists btree_gist;
create extension if not exists pg_trgm;
create extension if not exists pgcrypto;

select rolname, rolsuper, rolbypassrls from pg_roles where rolname like 'opdesk%' order by 1;
