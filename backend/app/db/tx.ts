// Transaction helpers. Every API query runs inside one of these, on a client from appPool (role opdesk_app).
//
//   withTx(fn)                         BEGIN → fn(client) → COMMIT, or ROLLBACK if fn throws.
//   withTenant({ clinicId, userId }, fn)  the same, plus the tenant context that Row-Level Security reads:
//       set_config('app.clinic_id', …, true) and set_config('app.user_id', …, true)
//
// The third argument `true` makes the setting LOCAL to the transaction (like SET LOCAL): it disappears at
// COMMIT/ROLLBACK, so a pooled connection never carries one clinic's context into the next request.
// DBMS concepts: transactions (atomicity), session/transaction-scoped settings, RLS.
import type pg from 'pg';
import { appPool } from './pool.js';

export interface TenantContext {
  /** From the verified session (req.auth), never from the request body/query/params. */
  clinicId: string;
  userId?: string | undefined;
}

export async function withTx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await appPool.connect();
  let broken: Error | undefined;
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    try {
      await client.query('rollback');
    } catch (rollbackErr) {
      // The connection is unusable (e.g. it was cut). Destroy it instead of returning it to the pool.
      broken = rollbackErr instanceof Error ? rollbackErr : new Error(String(rollbackErr));
    }
    throw err;
  } finally {
    client.release(broken);
  }
}

export async function withTenant<T>(ctx: TenantContext, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  if (!/^[1-9][0-9]*$/.test(ctx.clinicId)) throw new Error('withTenant: clinicId must be a positive integer string');
  if (ctx.userId !== undefined && !/^[1-9][0-9]*$/.test(ctx.userId)) {
    throw new Error('withTenant: userId must be a positive integer string');
  }
  return withTx(async (client) => {
    await client.query("select set_config('app.clinic_id', $1, true), set_config('app.user_id', $2, true)", [
      ctx.clinicId,
      ctx.userId ?? '',
    ]);
    return fn(client);
  });
}
