// Loads runtime SQL from backend/db/queries/<name>.sql and caches it.
//   sql('patients/search')  →  text of backend/db/queries/patients/search.sql
// Every runtime statement lives in its own file with a header comment (purpose, params, DBMS concept), so the
// SQL stays readable for the examiner and reviewable on its own. Parameters are $1..$n only, never spliced.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// app/db/sql.ts and dist/db/sql.js are both two folders below backend/, so this resolves in dev and build.
const DEFAULT_DIR = fileURLToPath(new URL('../../db/queries/', import.meta.url));

const NAME = /^[a-z0-9_-]+(\/[a-z0-9_-]+)*$/;

export function createSqlLoader(baseDir: string = DEFAULT_DIR) {
  const cache = new Map<string, string>();
  return function sql(name: string): string {
    const hit = cache.get(name);
    if (hit !== undefined) return hit;
    // Only lower-case path segments: no "..", no absolute paths, no extension games.
    if (!NAME.test(name)) throw new Error(`sql(): invalid query name "${name}"`);
    const file = path.join(baseDir, `${name}.sql`);
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      throw new Error(`sql(): no query file db/queries/${name}.sql`);
    }
    if (!text.trim()) throw new Error(`sql(): db/queries/${name}.sql is empty`);
    cache.set(name, text);
    return text;
  };
}

/** The loader for backend/db/queries. */
export const sql = createSqlLoader();
