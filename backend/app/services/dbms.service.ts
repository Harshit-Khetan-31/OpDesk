// "Under the hood" overview and the four live demos. SQL: db/queries/dbms/*.sql. Contract: API.md "Audit and DBMS demo".
// Everything runs as the normal app role inside withTenant, so Row-Level Security applies exactly as for any request.
import { sql } from '../db/sql.js';
import { withTenant, withTx } from '../db/tx.js';
import { AppError, toAppError } from '../lib/errors.js';
import type { SessionClaims } from '../lib/session.js';
import * as appointments from './appointments.service.js';
import * as doctors from './doctors.service.js';
import * as patients from './patients.service.js';

export async function overview(auth: SessionClaims) {
  return withTenant(auth, async (c) => ({
    tables: (await c.query<{ name: string; rows: string }>(sql('dbms/tables'))).rows.map((r) => ({ name: r.name, rows: Number(r.rows) })),
    views: (await c.query<{ name: string; sql: string }>(sql('dbms/views'))).rows,
    triggers: (await c.query<{ name: string; table: string; sql: string }>(sql('dbms/triggers'))).rows,
    functions: (await c.query<{ name: string; sql: string }>(sql('dbms/functions'))).rows,
    indexes: (await c.query<{ name: string; table: string; sql: string }>(sql('dbms/indexes'))).rows,
  }));
}

// ---- 1. concurrency ---------------------------------------------------------------------------
export async function concurrencyDemo(auth: SessionClaims) {
  const docs = (await doctors.listDoctors(auth)).filter((d) => d.isActive && d.schedule.length > 0);
  const people = (await patients.searchPatients(auth, '', 20, undefined)).items;
  if (docs.length === 0 || people.length < 20) throw new AppError(409, 'conflict', 'The demo needs a doctor with a schedule and 20 patients.');
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  let target: { doctorId: string; doctorName: string; start: string } | null = null;
  for (let n = 21; n <= 60 && !target; n++) {
    for (const d of docs) {
      const free = (await doctors.getSlots(auth, d.id, day(n))).slots.find((s) => s.available);
      if (free) { target = { doctorId: d.id, doctorName: d.fullName, start: free.start }; break; }
    }
  }
  if (!target) throw new AppError(409, 'conflict', 'No free slot found in the next 60 days.');
  const t = target;
  // 20 requests start together; the doctor row lock lets one through at a time and the exclusion constraint
  // appointments_no_overlap_excl turns every later one into slot_taken.
  const results = await Promise.allSettled(
    people.map((p) => appointments.bookAppointment(auth, { patientId: p.id, doctorId: t.doctorId, slotStart: t.start, source: 'phone', reason: 'DBMS demo' })),
  );
  const errors: Record<string, number> = {};
  let winner: string | null = null;
  for (const r of results) {
    if (r.status === 'fulfilled') winner = r.value.id;
    else {
      const code = toAppError(r.reason).code; // services throw raw database errors; this is the same translation the HTTP layer applies
      errors[code] = (errors[code] ?? 0) + 1;
    }
  }
  if (winner) await appointments.setStatus(auth, winner, 'cancelled'); // a cancelled visit frees the slot: the demo can run again
  return {
    attempts: results.length, succeeded: results.filter((r) => r.status === 'fulfilled').length,
    rejected: results.filter((r) => r.status === 'rejected').length, errors,
    slot: { doctor: t.doctorName, start: t.start }, cleanedUp: winner !== null,
  };
}

// ---- 2. rollback ------------------------------------------------------------------------------
class Rollback extends Error {}
interface Counts { open_admissions: number; invoices: number }
const shape = (c: Counts) => ({ openAdmissions: c.open_admissions, invoices: c.invoices });

export async function rollbackDemo(auth: SessionClaims) {
  const seen: { before?: Counts; failed?: Counts; success?: Counts; failure?: { code: string; message: string } } = {};
  try {
    await withTenant(auth, async (c) => {
      const adm = (await c.query<{ id: string }>(sql('dbms/admission_open'))).rows[0];
      if (!adm) throw new AppError(409, 'conflict', 'There is no admitted patient to demonstrate with.');
      const count = async () => (await c.query<Counts>(sql('dbms/counts'))).rows[0]!;
      seen.before = await count();
      await c.query('savepoint demo_fail');
      try {
        await c.query('select discharge_patient($1::bigint, now() - interval \'3650 days\')', [adm.id]); // before the admission began
      } catch (e) {
        const err = e as { code?: string; message?: string };
        seen.failure = { code: err.code ?? 'unknown', message: (err.message ?? '').split('\n')[0]! };
      }
      await c.query('rollback to savepoint demo_fail');
      seen.failed = await count();
      await c.query('select discharge_patient($1::bigint)', [adm.id]); // the real thing: closes the admission and bills it
      seen.success = await count();
      throw new Rollback(); // abandon the whole transaction
    });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
  const after = await withTenant(auth, async (c) => (await c.query<Counts>(sql('dbms/counts'))).rows[0]!);
  return {
    before: shape(seen.before!), afterFailedAttempt: shape(seen.failed!), insideSuccessfulAttempt: shape(seen.success!), after: shape(after),
    failure: seen.failure ?? null, rolledBack: JSON.stringify(shape(seen.before!)) === JSON.stringify(shape(after)),
  };
}

// ---- 3. explain -------------------------------------------------------------------------------
export const EXPLAIN_QUERIES = ['day-list', 'payments-range'] as const;
export type ExplainId = (typeof EXPLAIN_QUERIES)[number];
const ms = (plan: string[]) => Number(/Execution Time: ([0-9.]+) ms/.exec(plan.join('\n'))?.[1] ?? NaN);

export async function explainDemo(auth: SessionClaims, id: ExplainId) {
  return withTenant(auth, async (c) => {
    let text: string;
    let params: unknown[];
    if (id === 'day-list') {
      const d = (await doctors.listDoctors(auth)).find((x) => x.isActive);
      text = sql('dbms/explain_day_list');
      params = [d?.id ?? '0', new Date().toISOString().slice(0, 10)];
    } else {
      text = sql('dbms/explain_payments');
      params = [new Date(Date.now() - 30 * 86_400_000).toISOString(), new Date().toISOString()];
    }
    const run = async () => (await c.query<{ 'QUERY PLAN': string }>(`explain (analyze, summary on) ${text}`, params)).rows.map((r) => r['QUERY PLAN']);
    const off = async (v: 'off' | 'on') => c.query(`select set_config('enable_indexscan', '${v}', true), set_config('enable_bitmapscan', '${v}', true), set_config('enable_indexonlyscan', '${v}', true)`);
    await off('off'); await run(); const planBefore = await run();       // first run warms the cache, second is measured
    await off('on'); await run(); const planAfter = await run();
    return { queryId: id, sql: text.replace(/^--.*\n/gm, '').trim(), planBefore, planAfter, msBefore: ms(planBefore), msAfter: ms(planAfter) };
  });
}

// ---- 4. row-level security --------------------------------------------------------------------
// Only the signed-in clinic's own context is ever used with real data. The other contexts are a clinic id that
// does not exist and no clinic at all: the same query text returns the clinic's rows in the first case and
// nothing in the other two, because the database adds `clinic_id = app_clinic_id()` to every statement.
// (Setting another real clinic's id would be a cross-tenant read, so the demo never does that.)
export async function rlsDemo(auth: SessionClaims) {
  const one = async (clinicId: string) =>
    withTenant({ clinicId }, async (c) => (await c.query<{ patients: number; appointments: number }>(sql('dbms/rls_counts'))).rows[0]!);
  const none = await withTx(async (c) => (await c.query<{ patients: number; appointments: number }>(sql('dbms/rls_counts'))).rows[0]!);
  return {
    rows: [
      { context: `app.clinic_id = ${auth.clinicId} (your clinic)`, ...(await one(auth.clinicId)) },
      { context: 'app.clinic_id = 999999999 (no such clinic)', ...(await one('999999999')) },
      { context: 'no clinic set', ...none },
    ],
  };
}
