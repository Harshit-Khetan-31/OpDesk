// Tests the migration runner against the real test database.
// Each test gets its own throw-away schema (set as the connection's search_path) and its own temp folder of
// migration files, so it never touches the real migrations or the public schema of opdesk_test.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { env } from '../../app/config/env.js';

// Migrations run as the owner role, so these tests use DATABASE_URL_TEST (opdesk_owner on opdesk_test).
const ownerUrl = env.DATABASE_URL_TEST as string;
import { checksumOf, MigrationError, runMigrations } from '../../app/scripts/migrate-lib.js';

let dir: string;
let schema: string;
let client: pg.Client;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'opdesk-migrate-'));
  schema = `migrate_test_${process.pid}_${Date.now()}`;
  const admin = new pg.Client({ connectionString: ownerUrl });
  await admin.connect();
  await admin.query(`create schema ${schema}`); // name is built from numbers only, not user input
  await admin.end();
  client = new pg.Client({ connectionString: ownerUrl, options: `-c search_path=${schema}` });
  await client.connect();
});

afterEach(async () => {
  await client.end();
  const admin = new pg.Client({ connectionString: ownerUrl });
  await admin.connect();
  await admin.query(`drop schema if exists ${schema} cascade`);
  await admin.end();
  await rm(dir, { recursive: true, force: true });
});

const write = (file: string, sql: string) => writeFile(path.join(dir, file), sql, 'utf8');

describe('runMigrations', () => {
  it('applies pending files in order, then reports 0 applied on a second run', async () => {
    await write('002_second.sql', 'insert into widgets (name) values (\'b\');\n');
    await write('001_first.sql', 'create table widgets (id int generated always as identity primary key, name text not null);\n');

    const first = await runMigrations(client, dir);
    expect(first).toEqual({ applied: ['001_first.sql', '002_second.sql'], alreadyApplied: 0 });

    const second = await runMigrations(client, dir);
    expect(second).toEqual({ applied: [], alreadyApplied: 2 });

    const { rows } = await client.query('select version, name from schema_migrations order by version');
    expect(rows).toEqual([
      { version: '001', name: 'first' },
      { version: '002', name: 'second' },
    ]);
  });

  it('refuses to run when an applied file was edited, and applies nothing', async () => {
    await write('001_first.sql', 'create table widgets (id int);\n');
    await runMigrations(client, dir);

    await write('001_first.sql', 'create table widgets (id bigint);\n');
    await write('002_next.sql', 'create table gadgets (id int);\n');
    await expect(runMigrations(client, dir)).rejects.toThrow(/001_first\.sql was edited after it was applied/);

    const { rows } = await client.query("select to_regclass('gadgets') as t");
    expect(rows[0].t).toBeNull();
  });

  it('refuses when an applied file is missing or a new file is numbered before the latest', async () => {
    await write('001_a.sql', 'select 1;\n');
    await write('002_b.sql', 'select 1;\n');
    await runMigrations(client, dir);

    await rm(path.join(dir, '001_a.sql'));
    await expect(runMigrations(client, dir)).rejects.toThrow(/001_a\.sql is recorded as applied but the file is missing/);

    await write('001_a.sql', 'select 1;\n');
    await write('000_early.sql', 'select 1;\n');
    await expect(runMigrations(client, dir)).rejects.toThrow(/numbered before the latest applied migration \(002\)/);
  });

  it('rolls back a failing migration completely and reports the line and SQLSTATE', async () => {
    await write('001_ok.sql', 'create table widgets (id int);\n');
    await write('002_bad.sql', 'create table half_done (id int);\ninsert into no_such_table values (1);\n');

    const err = await runMigrations(client, dir).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MigrationError);
    expect((err as Error).message).toMatch(/002_bad\.sql failed and was rolled back \(line 2\).*\[SQLSTATE 42P01\]/);

    const { rows } = await client.query(
      "select to_regclass('widgets') as ok, to_regclass('half_done') as half, (select count(*)::int from schema_migrations) as n",
    );
    expect(rows[0]).toEqual({ ok: 'widgets', half: null, n: 1 });
  });

  it('rejects bad file names and files that manage their own transaction', async () => {
    await write('1_bad.sql', 'select 1;\n');
    await expect(runMigrations(client, dir)).rejects.toThrow(/Bad migration file name "1_bad\.sql"/);
    await rm(path.join(dir, '1_bad.sql'));

    await write('001_tx.sql', 'begin;\ncreate table t (id int);\ncommit;\n');
    await expect(runMigrations(client, dir)).rejects.toThrow(/contains its own BEGIN\/COMMIT/);
  });
});

describe('checksumOf', () => {
  it('gives the same hash for CRLF and LF line endings', () => {
    expect(checksumOf('select 1;\r\nselect 2;\r\n')).toBe(checksumOf('select 1;\nselect 2;\n'));
    expect(checksumOf('select 1;')).not.toBe(checksumOf('select 2;'));
  });
});
