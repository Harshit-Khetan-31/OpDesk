// Ask OPDesk: question → SQL (mock or live) → guard → read-only run → answer. Contract: API.md "Ask OPDesk".
import { env } from '../config/env.js';
import { checkSql } from '../ai/guard.js';
import { liveSql } from '../ai/live.js';
import { mockSql, SUGGESTIONS } from '../ai/mock.js';
import { runReadOnly } from '../ai/run.js';
import { sql } from '../db/sql.js';
import { withTenant } from '../db/tx.js';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import type { SessionClaims } from '../lib/session.js';

const rejected = (reason: string) => new AppError(400, 'rejected', reason);
const hits = new Map<string, number[]>();
/** 20 questions per 10 minutes per user (in this process). */
function limit(userId: string) {
  const now = Date.now();
  const recent = (hits.get(userId) ?? []).filter((t) => now - t < 600_000);
  if (recent.length >= 20) throw new AppError(429, 'rate_limited', 'That is 20 questions in 10 minutes. Wait a little, then ask again.');
  hits.set(userId, [...recent, now]);
}

const log = (auth: SessionClaims, q: string, sqlText: string | null, status: 'ok' | 'rejected' | 'error', reason: string | null, rows: number | null, ms: number | null) =>
  withTenant(auth, (c) => c.query(sql('ask/log'), [auth.clinicId, auth.userId, q, sqlText, status, reason, rows, ms])).catch((e) =>
    logger.warn({ err: { message: (e as Error).message } }, 'could not write ai_query_log'));

export async function ask(auth: SessionClaims, question: string) {
  limit(auth.userId);
  let generated: string | null;
  try {
    generated = env.AI_MODE === 'live' ? await liveSql(question) : mockSql(question);
  } catch (e) {
    logger.error({ err: { message: (e as Error).message } }, 'ask: could not get SQL');
    await log(auth, question, null, 'error', 'generation failed', null, null);
    throw new AppError(502, 'internal', 'Ask OPDesk could not reach the model. Try again in a moment.');
  }
  if (!generated) {
    const reason = env.AI_MODE === 'live' ? 'That question cannot be answered from the clinic data I can see.' : 'In demo mode I can answer the suggested questions. Try one of those.';
    await log(auth, question, null, 'rejected', reason, null, null);
    throw rejected(reason);
  }
  const checked = checkSql(generated);
  if (!checked.ok) {
    await log(auth, question, generated, 'rejected', checked.reason, null, null);
    throw rejected(checked.reason);
  }
  try {
    const a = await runReadOnly(auth.clinicId, checked.sql);
    await log(auth, question, checked.sql, 'ok', null, a.rows.length, a.ms);
    return { sql: checked.sql, columns: a.columns, rows: a.rows, chart: a.chart, summary: a.summary, mode: env.AI_MODE };
  } catch (e) {
    const code = (e as { code?: string }).code;
    await log(auth, question, checked.sql, 'error', code ?? 'run failed', null, null);
    if (code === '57014') throw rejected('That query took longer than 3 seconds, so it was stopped. Try a narrower question.');
    logger.error({ err: { message: (e as Error).message, code } }, 'ask: run failed');
    throw rejected('The database could not run that query.');
  }
}

export const history = (auth: SessionClaims) =>
  withTenant(auth, async (c) =>
    (await c.query<{ id: string; question: string; status: string; row_count: number | null; created_at: string }>(sql('ask/history'), [auth.userId])).rows.map(
      (r) => ({ id: r.id, question: r.question, status: r.status, rowCount: r.row_count, createdAt: r.created_at }),
    ));
export const suggestions = () => SUGGESTIONS;
