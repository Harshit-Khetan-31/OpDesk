// The PostgreSQL → API error mapper (app/lib/errors.ts), one case per SQLSTATE and per business-rule code.
// Real errors from the database go through the same mapper in tests/db/tx.test.ts.
import { describe, expect, it } from 'vitest';
import { AppError, fromPgError, isPgError, toAppError } from '../../app/lib/errors.js';

/** Builds an Error that looks like node-postgres' DatabaseError. */
function pgErr(code: string, message = 'boom', extra: { constraint?: string; detail?: string } = {}) {
  return Object.assign(new Error(message), { code, severity: 'ERROR', ...extra });
}

const mapped = (err: Error) => {
  const e = toAppError(err);
  return { status: e.status, code: e.code, message: e.message };
};

describe('SQLSTATE mapping', () => {
  it.each([
    ['23505', {}, 409, 'conflict'],
    ['23505', { constraint: 'admissions_bed_active_uniq' }, 409, 'bed_occupied'],
    ['23505', { constraint: 'admissions_patient_active_uniq' }, 409, 'patient_admitted'],
    ['23P01', { constraint: 'appointments_no_overlap_excl' }, 409, 'slot_taken'],
    ['23P01', { constraint: 'doctor_schedules_no_overlap_excl' }, 409, 'conflict'],
    ['23503', { detail: 'Key (clinic_id, patient_id)=(1, 9) is not present in table "patients".' }, 404, 'not_found'],
    ['23503', { detail: 'Key (id)=(4) is still referenced from table "doctors".' }, 409, 'conflict'],
    ['23514', { constraint: 'patients_phone_chk' }, 400, 'invalid'],
    ['23502', {}, 400, 'invalid'],
    ['22P02', {}, 400, 'invalid'],
    ['22003', {}, 400, 'invalid'],
    ['22007', {}, 400, 'invalid'],
    ['22008', {}, 400, 'invalid'],
    ['22021', {}, 400, 'invalid'],
    ['22P05', {}, 400, 'invalid'],
    ['40001', {}, 409, 'conflict'],
    ['40P01', {}, 409, 'conflict'],
    ['55P03', {}, 409, 'conflict'],
  ] as const)('%s %o → %i %s', (code, extra, status, apiCode) => {
    expect(mapped(pgErr(code, 'x', extra))).toMatchObject({ status, code: apiCode });
  });

  it('42501 from a row-level security policy → 404 not_found (never reveal another clinic)', () => {
    const err = pgErr('42501', 'new row violates row-level security policy for table "departments"');
    expect(mapped(err)).toEqual({ status: 404, code: 'not_found', message: 'Record not found.' });
  });

  it('42501 from a missing GRANT is our bug → 500 internal', () => {
    expect(mapped(pgErr('42501', 'permission denied for table schema_migrations'))).toMatchObject({
      status: 500,
      code: 'internal',
    });
  });

  it('unknown SQLSTATEs → 500 internal with a fixed message', () => {
    expect(mapped(pgErr('42P01', 'relation "nope" does not exist'))).toEqual({
      status: 500,
      code: 'internal',
      message: 'Something went wrong.',
    });
  });

  it('never copies Postgres text (table names, values) into the message', () => {
    const err = pgErr('23505', 'duplicate key value violates unique constraint "patients_clinic_mrn_uniq"', {
      detail: 'Key (clinic_id, mrn)=(1, OPD-000001) already exists.',
    });
    const { message } = toAppError(err);
    expect(message).not.toMatch(/patients|mrn|OPD-000001|constraint/);
  });
});

describe('business rules raised as P0001 "<code>: <message>"', () => {
  it.each([
    ['not_found', 404],
    ['slot_in_past', 400],
    ['slot_misaligned', 400],
    ['outside_schedule', 400],
    ['doctor_on_leave', 409],
    ['invalid_transition', 409],
    ['invoice_exists', 409],
    ['invoice_locked', 409],
    ['invoice_not_payable', 409],
    ['overpayment', 409],
    ['already_discharged', 409],
    ['slug_taken', 409],
  ] as const)('%s → %i with the SQL message as a sentence', (code, status) => {
    const e = toAppError(pgErr('P0001', `${code}: something about it`));
    expect(e).toMatchObject({ status, code, message: 'Something about it.' });
  });

  it('keeps a message that already ends with punctuation', () => {
    expect(toAppError(pgErr('P0001', 'overpayment: too much!')).message).toBe('Too much!');
  });

  it('no_tenant (forgot withTenant) and unknown codes → 500 internal', () => {
    expect(toAppError(pgErr('P0001', 'no_tenant: app.clinic_id is not set')).status).toBe(500);
    expect(toAppError(pgErr('P0001', 'made_up: whatever')).status).toBe(500);
    expect(toAppError(pgErr('P0001', 'no prefix at all')).status).toBe(500);
    expect(fromPgError(pgErr('P0001', 'made_up: x'))).toBeNull();
  });
});

describe('toAppError / isPgError', () => {
  it('passes AppError through unchanged', () => {
    const e = new AppError(403, 'forbidden', 'Not allowed.');
    expect(toAppError(e)).toBe(e);
    expect(e.toBody()).toEqual({ error: { code: 'forbidden', message: 'Not allowed.' } });
  });

  it('includes fields in the body only when present', () => {
    expect(new AppError(400, 'invalid', 'Check.', { phone: 'Too short' }).toBody()).toEqual({
      error: { code: 'invalid', message: 'Check.', fields: { phone: 'Too short' } },
    });
  });

  it('plain errors and non-errors → 500 internal', () => {
    expect(toAppError(new Error('secret detail')).toBody()).toEqual({
      error: { code: 'internal', message: 'Something went wrong.' },
    });
    expect(toAppError('a string').status).toBe(500);
    expect(toAppError(null).status).toBe(500);
  });

  it('recognises only 5-character SQLSTATE codes', () => {
    expect(isPgError(pgErr('23505'))).toBe(true);
    expect(isPgError(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }))).toBe(false);
    expect(isPgError({ code: '23505', message: 'not an Error instance' })).toBe(false);
  });
});
