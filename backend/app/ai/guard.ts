// The SQL check every Ask OPDesk statement passes BEFORE it reaches the database.
// This is a second wall: the first is the database itself (role opdesk_ai can only SELECT the ai_* views, in a
// read-only transaction, with a 3 s timeout). The guard exists so that a bad statement is refused with a clear
// reason, never run, and logged. It is a token-level check, not a full SQL parser, so it errs on the side of
// refusing: comments, quoted identifiers, dollar quoting and anything it cannot classify are rejected.
export type GuardResult = { ok: true; sql: string } | { ok: false; reason: string };

export const MAX_ROWS = 500;
const MAX_LENGTH = 3000;
const no = (reason: string): GuardResult => ({ ok: false, reason });

/** Words that never belong in a read-only analytics query. Matched as whole words on the text with literals removed. */
const DENY_WORDS = [
  'insert', 'update', 'delete', 'drop', 'alter', 'create', 'truncate', 'grant', 'revoke', 'copy', 'call', 'do', 'execute',
  'set', 'reset', 'begin', 'commit', 'rollback', 'savepoint', 'vacuum', 'analyze', 'listen', 'notify', 'lock', 'into',
  'dblink', 'set_config', 'current_setting', 'query_to_xml', 'table_to_xml', 'xmlparse', 'recursive', 'lateral',
  'information_schema', 'generate_series', 'repeat', 'lo_import', 'lo_export',
];
const DENY_PREFIX = /\b(pg_[a-z0-9_]*|lo_[a-z0-9_]*|txid_[a-z0-9_]*)\b/;

export function checkSql(input: string): GuardResult {
  let text = input.trim().replace(/;\s*$/, '');
  if (!text) return no('The statement is empty.');
  if (text.length > MAX_LENGTH) return no(`The statement is longer than ${MAX_LENGTH} characters.`);
  if (/--|\/\*|\*\//.test(text)) return no('Comments are not allowed.');
  if (/\$\$|\$[a-z_]*\$/i.test(text)) return no('Dollar quoting is not allowed.');
  if (text.includes('"')) return no('Quoted identifiers are not allowed.');
  if (text.includes('\\')) return no('Backslashes are not allowed.');
  // Blank out string literals so words inside them are not mistaken for SQL ('' is an escaped quote).
  const masked = text.replace(/'(?:[^']|'')*'/g, ' lit ');
  if (masked.includes("'")) return no('A string literal is not closed.');
  if (masked.includes(';')) return no('Only one statement is allowed.');
  const low = masked.toLowerCase();
  if (!/^\s*(select|with)\b/.test(low)) return no('Only SELECT statements are allowed.');
  for (const w of DENY_WORDS) if (new RegExp(`\\b${w}\\b`).test(low)) return no(`“${w}” is not allowed in a question.`);
  if (DENY_PREFIX.test(low)) return no('System functions are not allowed.');
  if (/\bfor\s+(update|share|no\s+key|key\s+share)\b/.test(low)) return no('Row locking is not allowed.');

  // Relations: every FROM / JOIN must name an ai_* view or a WITH name. `extract(x from y)`, `trim(... from ...)` and
  // `is distinct from` use the word FROM without naming a relation, so they are neutralised first.
  let scan = low.replace(/\bdistinct\s+from\b/g, 'distinct_from');
  for (let i = 0; i < 4; i++) scan = scan.replace(/\b(extract|trim|substring|overlay|position)\s*\([^()]*\)/g, 'x');
  const ctes = new Set<string>();
  for (const m of scan.matchAll(/(?:\bwith|,)\s+([a-z_][a-z0-9_]*)\s+as\s*\(/g)) ctes.add(m[1]!);
  for (const m of scan.matchAll(/\b(?:from|join)\s+([a-z_][a-z0-9_.]*|\()/g)) {
    const name = m[1]!;
    if (name === '(') continue; // a subquery: its own FROM is checked by the same scan
    if (!/^ai_[a-z_]+$/.test(name) && !ctes.has(name)) return no(`Only the ai_* views can be queried (found “${name}”).`);
  }
  // `from a, b` (comma join) would let a second relation in without a JOIN keyword: refuse it.
  for (const m of scan.matchAll(/\bfrom\b/g)) {
    let depth = 0;
    for (let i = m.index! + 4; i < scan.length; i++) {
      const ch = scan[i]!;
      if (ch === '(') depth++;
      else if (ch === ')') { if (depth === 0) break; depth--; }
      else if (depth === 0) {
        if (ch === ',') return no('Use JOIN instead of a comma between tables.');
        if (/^(where|group|order|limit|having|union|intersect|except|join|inner|left|right|full|cross|on|window|offset|fetch)\b/.test(scan.slice(i)) && /\W/.test(scan[i - 1] ?? ' ')) break;
      }
    }
  }
  if (!/\bai_[a-z_]+\b/.test(scan)) return no('The query must read from an ai_* view.');

  // LIMIT: required and at most 500; add one when missing.
  const lim = [...low.matchAll(/\blimit\s+(\d+)\s*$/g)].at(-1);
  if (/\blimit\b/.test(low) && !lim) return no('LIMIT must be a plain number at the end of the query.');
  if (lim && Number(lim[1]) > MAX_ROWS) return no(`LIMIT must be ${MAX_ROWS} or less.`);
  if (!lim) text = `${text} limit ${MAX_ROWS}`;
  return { ok: true, sql: text };
}
