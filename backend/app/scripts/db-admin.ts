// Shared database-admin steps used by `npm run db:reset` and the test setup (tests/setup/db.ts).
import type pg from 'pg';

/**
 * Empties a database: drops and recreates the public schema (taking every table, view, function, type and
 * the extensions in it), then restores the rights and extensions a fresh database has.
 * Callers must check that the target is allowed to be reset.
 */
export async function resetPublicSchema(client: pg.ClientBase): Promise<void> {
  await client.query('begin');
  try {
    await client.query('drop schema if exists public cascade');
    await client.query('create schema public');
    // Same rights as a fresh database: everyone may look up names, only the owner creates objects.
    // (Migration 001 then narrows this to opdesk_app and opdesk_ai.)
    await client.query('grant usage on schema public to public');
    // Dropping public also dropped these. All three are "trusted", so the database owner may recreate them.
    await client.query('create extension if not exists btree_gist');
    await client.query('create extension if not exists pg_trgm');
    await client.query('create extension if not exists pgcrypto');
    await client.query('commit');
  } catch (err) {
    await client.query('rollback');
    throw err;
  }
}
