// The migration runner's logic, kept separate from the CLI (migrate.ts) so tests can call it.
//
// Rules it enforces (see .claude/skills/postgres-dbms/SKILL.md, "Migrations"):
//   - files are db/migrations/NNN_name.sql, applied in version order, each in its own transaction;
//   - every applied file is recorded in schema_migrations with its sha256 checksum;
//   - an applied file that was edited, deleted, or a new file numbered before the latest applied one
//     stops the run before anything is applied.
// DBMS concepts: transactions (all-or-nothing per migration), advisory locks (one runner at a time).
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type pg from 'pg';

export const MIGRATION_FILE_PATTERN = /^(\d{3})_([a-z0-9_]+)\.sql$/;

// Key for pg_advisory_lock: any constant works, it only has to be the same for every runner.
const MIGRATION_LOCK_KEY = 7_311_001;

// A migration file must not manage its own transaction, because the runner wraps it in one.
// (A PL/pgSQL `begin` has no semicolon after it, so function bodies don't match.)
const OWN_TRANSACTION_PATTERN = /^\s*(begin|start\s+transaction|commit|rollback)\s*;/im;

export class MigrationError extends Error {
  override name = 'MigrationError';
}

export interface MigrationFile {
  version: string;
  name: string;
  file: string;
  sql: string;
  checksum: string;
}

export interface MigrateResult {
  /** Files applied by this run, in order. */
  applied: string[];
  /** Migrations that were already applied before this run. */
  alreadyApplied: number;
}

/** sha256 of the file with line endings normalised, so a Windows (CRLF) and a Linux (LF) checkout agree. */
export function checksumOf(sql: string): string {
  return createHash('sha256').update(sql.replace(/\r\n/g, '\n'), 'utf8').digest('hex');
}

/** Reads and validates every .sql file in `dir`, sorted by version. */
export async function readMigrations(dir: string): Promise<MigrationFile[]> {
  const names = (await readdir(dir)).filter((f) => f.toLowerCase().endsWith('.sql')).sort();
  const files: MigrationFile[] = [];
  const seen = new Map<string, string>();

  for (const file of names) {
    const match = MIGRATION_FILE_PATTERN.exec(file);
    if (!match) {
      throw new MigrationError(
        `Bad migration file name "${file}". Use NNN_name.sql: three digits, then lower-case snake_case (e.g. 001_core_tables.sql).`,
      );
    }
    const version = match[1] ?? '';
    const name = match[2] ?? '';
    const other = seen.get(version);
    if (other) {
      throw new MigrationError(`Two migrations share version ${version}: ${other} and ${file}. Renumber one of them.`);
    }
    seen.set(version, file);

    const sql = await readFile(path.join(dir, file), 'utf8');
    if (OWN_TRANSACTION_PATTERN.test(sql)) {
      throw new MigrationError(
        `${file} contains its own BEGIN/COMMIT/ROLLBACK. Remove it: the runner already wraps each migration in a transaction.`,
      );
    }
    files.push({ version, name, file, sql, checksum: checksumOf(sql) });
  }
  return files;
}

/** 1-based line number of a 1-based character position reported by Postgres. */
function lineOf(sql: string, position: string | undefined): number | undefined {
  const pos = Number(position);
  if (!Number.isInteger(pos) || pos < 1) return undefined;
  return sql.slice(0, pos - 1).split('\n').length;
}

/**
 * Applies pending migrations from `dir` using `client` (connected as the schema owner).
 * Throws MigrationError, with nothing applied, if an applied file changed or went missing.
 */
export async function runMigrations(
  client: pg.ClientBase,
  dir: string,
  log: (line: string) => void = () => {},
): Promise<MigrateResult> {
  const files = await readMigrations(dir);

  // Session-level lock: a second runner started at the same time waits here instead of
  // applying the same migration twice.
  await client.query('select pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
  try {
    await client.query(`
      create table if not exists schema_migrations (
        version    text        primary key,
        name       text        not null,
        checksum   text        not null,
        applied_at timestamptz not null default now()
      )`);

    const { rows: appliedRows } = await client.query<{ version: string; name: string; checksum: string }>(
      'select version, name, checksum from schema_migrations order by version',
    );

    // 1. Everything already applied must still be on disk, byte-for-byte the same.
    const onDisk = new Map(files.map((f) => [f.version, f]));
    for (const row of appliedRows) {
      const file = onDisk.get(row.version);
      if (!file) {
        throw new MigrationError(
          `Migration ${row.version}_${row.name}.sql is recorded as applied but the file is missing from ${dir}.\n` +
            'Restore it. Applied migrations are never deleted; undo a change with a new migration.',
        );
      }
      if (file.checksum !== row.checksum) {
        throw new MigrationError(
          `Migration ${file.file} was edited after it was applied.\n` +
            `  checksum when applied: ${row.checksum.slice(0, 16)}…\n` +
            `  checksum on disk now:  ${file.checksum.slice(0, 16)}…\n` +
            'Never edit an applied migration. Revert the file (git checkout -- <file>) and put the change in a new numbered migration.',
        );
      }
    }

    // 2. New files must come after the latest applied version, so every database applies them in the same order.
    const appliedVersions = new Set(appliedRows.map((r) => r.version));
    const latest = appliedRows.at(-1)?.version;
    const pending = files.filter((f) => !appliedVersions.has(f.version));
    for (const f of pending) {
      if (latest !== undefined && f.version < latest) {
        throw new MigrationError(
          `${f.file} is numbered before the latest applied migration (${latest}). Give it a number after ${latest}.`,
        );
      }
    }

    // 3. Apply each pending file in its own transaction: it either fully applies and is recorded, or nothing changes.
    const applied: string[] = [];
    for (const f of pending) {
      const started = performance.now();
      await client.query('begin');
      try {
        await client.query(f.sql);
        await client.query('insert into schema_migrations (version, name, checksum) values ($1, $2, $3)', [
          f.version,
          f.name,
          f.checksum,
        ]);
        await client.query('commit');
      } catch (err) {
        await client.query('rollback');
        const e = err as { message?: string; code?: string; position?: string };
        const line = lineOf(f.sql, e.position);
        throw new MigrationError(
          `${f.file} failed and was rolled back${line ? ` (line ${line})` : ''}: ${e.message ?? String(err)}` +
            (e.code ? ` [SQLSTATE ${e.code}]` : ''),
        );
      }
      log(`  applied ${f.file} (${Math.round(performance.now() - started)} ms)`);
      applied.push(f.file);
    }

    return { applied, alreadyApplied: appliedRows.length };
  } finally {
    await client.query('select pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]);
  }
}
