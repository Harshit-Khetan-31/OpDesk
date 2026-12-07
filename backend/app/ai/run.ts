// Runs a checked statement on the read-only pool (role opdesk_ai) and shapes the answer.
import pg from 'pg';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

let aiPool: pg.Pool | undefined;
function pool(): pg.Pool {
  if (!env.DATABASE_URL_READONLY) throw new Error('DATABASE_URL_READONLY is not set');
  aiPool ??= new pg.Pool({ connectionString: env.DATABASE_URL_READONLY, max: 3, connectionTimeoutMillis: 5000, application_name: 'opdesk-ai' });
  aiPool.on('error', (e) => logger.error({ err: { message: e.message } }, 'ai pool error'));
  return aiPool;
}
export async function closeAiPool() { await aiPool?.end(); aiPool = undefined; }

const TYPE: Record<number, string> = { 16: 'boolean', 20: 'integer', 21: 'integer', 23: 'integer', 25: 'text', 1043: 'text', 1082: 'date', 1114: 'timestamp', 1184: 'timestamp', 1700: 'numeric', 700: 'numeric', 701: 'numeric' };
export interface Answer {
  columns: { name: string; type: string }[];
  rows: (string | number | boolean | null)[][];
  chart: { kind: 'line' | 'bar' | 'table' | 'number'; x?: string; y?: string };
  summary: string;
  ms: number;
}

export async function runReadOnly(clinicId: string, sql: string): Promise<Answer> {
  if (!/^[1-9][0-9]*$/.test(clinicId)) throw new Error('bad clinic id');
  const started = Date.now();
  const c = await pool().connect();
  try {
    await c.query('begin read only');
    await c.query("select set_config('app.clinic_id', $1, true)", [clinicId]);
    await c.query('set local statement_timeout = 3000');
    const res = await c.query<unknown[]>({ text: sql, rowMode: 'array' });
    const columns = res.fields.map((f) => ({ name: f.name, type: TYPE[f.dataTypeID] ?? 'text' }));
    const rows = (res.rows as unknown[][]).slice(0, 500).map((r) => r.map((v) => (v instanceof Date ? v.toISOString() : (v as string | number | boolean | null))));
    return { columns, rows, chart: chartFor(columns), summary: summarise(columns, rows), ms: Date.now() - started };
  } finally {
    await c.query('rollback').catch(() => undefined); // the transaction is never committed
    c.release();
  }
}

function chartFor(cols: { name: string; type: string }[]): Answer['chart'] {
  const nums = cols.filter((c) => c.type === 'numeric' || c.type === 'integer');
  if (cols.length === 1 && nums.length === 1) return { kind: 'number', y: cols[0]!.name };
  const first = cols[0];
  if (first && nums.length >= 1 && cols.length >= 2) {
    const y = nums.find((n) => n.name !== first.name)?.name;
    if (y && (first.type === 'date' || first.type === 'timestamp')) return { kind: 'line', x: first.name, y };
    if (y && first.type === 'text') return { kind: 'bar', x: first.name, y };
    if (y && first.type === 'integer') return { kind: 'bar', x: first.name, y };
  }
  return { kind: 'table' };
}

function summarise(cols: { name: string }[], rows: unknown[][]): string {
  if (rows.length === 0) return 'No rows matched.';
  if (rows.length === 1 && cols.length === 1) return `${cols[0]!.name.replace(/_/g, ' ')}: ${String(rows[0]![0])}.`;
  const top = rows[0]!;
  return `${rows.length} row${rows.length === 1 ? '' : 's'}. First: ${cols.slice(0, 2).map((c, i) => `${c.name.replace(/_/g, ' ')} ${String(top[i])}`).join(', ')}.`;
}
