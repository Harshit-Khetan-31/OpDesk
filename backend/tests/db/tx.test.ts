// withTx / withTenant (app/db/tx.ts) against opdesk_test through the API's own pool (role opdesk_app),
// and real database errors through the error mapper, to prove the SQLSTATEs and messages it expects.
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appDatabaseUrl } from '../../app/config/env.js';
import { closePools } from '../../app/db/pool.js';
import { withTenant, withTx } from '../../app/db/tx.js';
import { toAppError } from '../../app/lib/errors.js';
import { appClient, createClinic, ownerClient } from '../helpers/db.js';
import { createDoctor, createPatient } from '../helpers/fixtures.js';

let owner: pg.Client;
let app: pg.Client;
let clinicA: string;
let clinicB: string;
let patientA: string;
let patientB: string;
let doctorA: string;

/** Runs fn, expects it to fail, and returns the mapped API error. */
async function apiError(p: Promise<unknown>) {
  try {
    await p;
  } catch (err) {
    const e = toAppError(err);
    return { status: e.status, code: e.code, message: e.message };
  }
  throw new Error('expected an error');
}

beforeAll(async () => {
  owner = await ownerClient();
  app = await appClient();
  clinicA = await createClinic(owner, `tx-a-${Date.now()}`);
  clinicB = await createClinic(owner, `tx-b-${Date.now()}`);
  patientA = await createPatient(app, clinicA, 'Asha Kulkarni');
  await createPatient(app, clinicA, 'Imran Shaikh');
  patientB = await createPatient(app, clinicB, 'Kavita Rao');
  doctorA = await createDoctor(app, clinicA);
});

afterAll(async () => {
  await closePools();
  await app.end();
  await owner.end();
});

describe('the API pool', () => {
  it('connects as opdesk_app, not as the table owner', async () => {
    expect(new URL(appDatabaseUrl).username).toBe('opdesk_app');
    const user = await withTx(async (c) => (await c.query<{ u: string }>('select current_user as u')).rows[0]!.u);
    expect(user).toBe('opdesk_app');
  });
});

describe('withTenant', () => {
  it("shows only the given clinic's rows", async () => {
    const names = (clinicId: string) =>
      withTenant({ clinicId }, async (c) =>
        (await c.query<{ full_name: string }>('select full_name from patients order by full_name')).rows.map(
          (r) => r.full_name,
        ),
      );
    expect(await names(clinicA)).toEqual(['Asha Kulkarni', 'Imran Shaikh']);
    expect(await names(clinicB)).toEqual(['Kavita Rao']);
  });

  it("cannot read another clinic's row even by id", async () => {
    const rows = await withTenant({ clinicId: clinicA }, async (c) =>
      (await c.query('select id from patients where id = $1', [patientB])).rows,
    );
    expect(rows).toEqual([]);
  });

  it('withTx without a tenant sees no tenant rows at all', async () => {
    const n = await withTx(async (c) => (await c.query<{ n: string }>('select count(*) as n from patients')).rows[0]!.n);
    expect(n).toBe('0');
  });

  it('sets app.clinic_id and app.user_id for the transaction only (the pooled connection is left clean)', async () => {
    const inside = await withTenant({ clinicId: clinicA, userId: doctorA }, async (c) =>
      (await c.query<{ clinic: string; usr: string; pid: number }>(
        "select current_setting('app.clinic_id', true) as clinic, current_setting('app.user_id', true) as usr, pg_backend_pid() as pid",
      )).rows[0]!,
    );
    expect(inside).toMatchObject({ clinic: clinicA, usr: doctorA });
    const after = await withTx(async (c) =>
      (await c.query<{ clinic: string | null; pid: number }>(
        "select current_setting('app.clinic_id', true) as clinic, pg_backend_pid() as pid",
      )).rows[0]!,
    );
    expect(after.pid).toBe(inside.pid); // same pooled connection reused…
    expect(after.clinic ?? '').toBe(''); // …and the setting is gone
  });

  it('rolls back everything when fn throws', async () => {
    const name = `Rollback Dept ${Date.now()}`;
    await expect(
      withTenant({ clinicId: clinicA }, async (c) => {
        await c.query('insert into departments (clinic_id, name) values ($1, $2)', [clinicA, name]);
        throw new Error('stop');
      }),
    ).rejects.toThrow('stop');
    const rows = await withTenant({ clinicId: clinicA }, async (c) =>
      (await c.query('select 1 from departments where name = $1', [name])).rows,
    );
    expect(rows).toHaveLength(0);
  });

  it('rejects ids that are not positive integers before touching the database', async () => {
    await expect(withTenant({ clinicId: '1 or 1=1' }, async () => 1)).rejects.toThrow(/clinicId/);
    await expect(withTenant({ clinicId: '0' }, async () => 1)).rejects.toThrow(/clinicId/);
    await expect(withTenant({ clinicId: clinicA, userId: 'abc' }, async () => 1)).rejects.toThrow(/userId/);
  });
});

describe('real database errors → API errors', () => {
  const inA = <T>(fn: (c: pg.PoolClient) => Promise<T>) => withTenant({ clinicId: clinicA }, fn);

  it('23505 unique → 409 conflict', async () => {
    const name = `Dup Dept ${Date.now()}`;
    await inA((c) => c.query('insert into departments (clinic_id, name) values ($1, $2)', [clinicA, name]));
    expect(
      await apiError(inA((c) => c.query('insert into departments (clinic_id, name) values ($1, $2)', [clinicA, name]))),
    ).toEqual({ status: 409, code: 'conflict', message: 'That record already exists.' });
  });

  it('23P01 on appointments_no_overlap_excl → 409 slot_taken', async () => {
    const insert = (token: number, start: string) =>
      inA((c) =>
        c.query(
          `insert into appointments (clinic_id, patient_id, doctor_id, slot_start, slot_end, visit_date, token_no, source)
           values ($1, $2, $3, $4::timestamptz, $4::timestamptz + interval '15 min', '2027-01-04', $5, 'walk_in')`,
          [clinicA, patientA, doctorA, start, token],
        ),
      );
    await insert(1, '2027-01-04T10:00:00+05:30');
    expect(await apiError(insert(2, '2027-01-04T10:05:00+05:30'))).toMatchObject({ status: 409, code: 'slot_taken' });
  });

  it("23503 pointing at another clinic's patient → 404 not_found", async () => {
    expect(
      await apiError(
        inA((c) =>
          c.query(
            `insert into appointments (clinic_id, patient_id, doctor_id, slot_start, slot_end, visit_date, token_no, source)
             values ($1, $2, $3, '2027-01-05T10:00:00+05:30', '2027-01-05T10:15:00+05:30', '2027-01-05', 1, 'walk_in')`,
            [clinicA, patientB, doctorA],
          ),
        ),
      ),
    ).toMatchObject({ status: 404, code: 'not_found' });
  });

  it('23514 check (bad phone) → 400 invalid', async () => {
    expect(
      await apiError(
        inA((c) =>
          c.query(
            `insert into patients (clinic_id, full_name, gender, date_of_birth, phone) values ($1, 'X Y', 'male', '1990-01-01', '12345')`,
            [clinicA],
          ),
        ),
      ),
    ).toMatchObject({ status: 400, code: 'invalid' });
  });

  it('22P02 malformed value → 400 invalid', async () => {
    expect(await apiError(inA((c) => c.query('select $1::bigint', ['abc'])))).toMatchObject({
      status: 400,
      code: 'invalid',
    });
  });

  it('42501 row-level security (row for another clinic) → 404 not_found', async () => {
    expect(
      await apiError(inA((c) => c.query("insert into departments (clinic_id, name) values ($1, 'Sneaky')", [clinicB]))),
    ).toEqual({ status: 404, code: 'not_found', message: 'Record not found.' });
  });

  it('42501 missing grant → 500 internal', async () => {
    expect(await apiError(inA((c) => c.query('select * from schema_migrations')))).toMatchObject({
      status: 500,
      code: 'internal',
    });
  });

  it('P0001 not_found from set_appointment_status → 404 with the SQL message', async () => {
    expect(await apiError(inA((c) => c.query("select set_appointment_status(999999999, 'checked_in')")))).toEqual({
      status: 404,
      code: 'not_found',
      message: 'Appointment 999999999 does not exist in this clinic.',
    });
  });

  it('P0001 no_tenant (function called without withTenant) → 500 internal', async () => {
    expect(
      await apiError(
        withTx((c) =>
          c.query("select book_appointment($1, $2, '2027-01-06T10:00:00+05:30', 'walk_in', null)", [patientA, doctorA]),
        ),
      ),
    ).toMatchObject({ status: 500, code: 'internal' });
  });
});
