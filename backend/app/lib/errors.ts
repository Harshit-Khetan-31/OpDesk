// AppError and the mapping from PostgreSQL errors to the API error shape in contracts/API.md ("Errors").
// Services throw AppError for their own checks; database errors (constraints, RLS, the `code: message`
// exceptions raised by our functions and triggers) are translated here, so routes never inspect SQLSTATEs.

export interface ErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> };
}

export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = 'AppError';
  }

  toBody(): ErrorBody {
    return { error: { code: this.code, message: this.message, ...(this.fields ? { fields: this.fields } : {}) } };
  }
}

export const notFound = (what = 'Record') => new AppError(404, 'not_found', `${what} not found.`);
export const internalError = () => new AppError(500, 'internal', 'Something went wrong.');

/** The fields of a node-postgres DatabaseError that the mapper reads. */
export interface PgErrorLike {
  code: string;
  message: string;
  constraint?: string | undefined;
  detail?: string | undefined;
}

/** True for errors that came from the PostgreSQL server (they carry a 5-character SQLSTATE). */
export function isPgError(err: unknown): err is PgErrorLike {
  if (!(err instanceof Error)) return false;
  const code: unknown = (err as Error & { code?: unknown }).code;
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code);
}

/**
 * Codes our SQL raises as `raise exception '<code>: <message>'` (SQLSTATE P0001), with their HTTP status.
 * Source: backend/db/migrations/004_triggers.sql and 005_functions.sql. `no_tenant` is deliberately absent:
 * it means the code forgot withTenant(), which is a server bug (500), not something the client did.
 */
const BUSINESS_RULES: Record<string, number> = {
  not_found: 404,
  slot_in_past: 400,
  slot_misaligned: 400,
  outside_schedule: 400,
  doctor_on_leave: 409,
  invalid_transition: 409,
  invoice_exists: 409,
  invoice_locked: 409,
  invoice_not_payable: 409,
  overpayment: 409,
  already_discharged: 409,
  slug_taken: 409,
};

/** "slot_in_past: 2026-12-01 10:00 is in the past" → "2026-12-01 10:00 is in the past." */
function sentence(text: string): string {
  const t = text.trim();
  if (!t) return t;
  const first = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(first) ? first : `${first}.`;
}

/**
 * Translates a PostgreSQL error into an AppError, or returns null if it is not one we expose
 * (the caller then answers 500 `internal`). Messages are fixed strings except for business rules,
 * whose text we wrote ourselves in SQL; Postgres' own messages (table and column names) never leak.
 */
export function fromPgError(err: PgErrorLike): AppError | null {
  switch (err.code) {
    case 'P0001': {
      const m = /^([a-z_]+):\s*(.*)$/s.exec(err.message);
      if (!m) return null;
      const [, code, text] = m as unknown as [string, string, string];
      const status = BUSINESS_RULES[code];
      return status ? new AppError(status, code, sentence(text)) : null;
    }
    case '23505': // unique_violation
      // The two partial unique indexes over open admissions (003) carry the bed rules.
      if (err.constraint === 'admissions_bed_active_uniq') return new AppError(409, 'bed_occupied', 'That bed already has a patient.');
      if (err.constraint === 'admissions_patient_active_uniq') return new AppError(409, 'patient_admitted', 'This patient is already admitted to another bed.');
      return new AppError(409, 'conflict', 'That record already exists.');
    case '23P01': // exclusion_violation
      return err.constraint === 'appointments_no_overlap_excl'
        ? new AppError(409, 'slot_taken', 'That slot was just taken.')
        : new AppError(409, 'conflict', 'That overlaps an existing entry.');
    case '23503': // foreign_key_violation
      // Deleting or re-keying a row that others still point to vs. pointing at a row that is not there.
      // Composite (clinic_id, id) keys make "another clinic's id" fail here too, so it reads as not found.
      return err.detail?.includes('is still referenced')
        ? new AppError(409, 'conflict', 'This record is still in use.')
        : new AppError(404, 'not_found', 'A referenced record was not found.');
    case '23514': // check_violation
    case '23502': // not_null_violation
      return new AppError(400, 'invalid', 'Some values are missing or out of range.');
    case '22P02': // invalid_text_representation (e.g. 'abc'::bigint, bad enum value)
    case '22003': // numeric_value_out_of_range
    case '22007': // invalid_datetime_format
    case '22008': // datetime_field_overflow
    case '22021': // character_not_in_repertoire: a NUL character (\u0000) in text, which Postgres cannot store
    case '22P05': // untranslatable_character
      return new AppError(400, 'invalid', 'A value has the wrong format.');
    case '42501': // insufficient_privilege
      // A row-level security WITH CHECK failure means the row would belong to another clinic: answer as if
      // the target does not exist. Any other permission error is a grant bug on our side (500).
      return /row-level security/i.test(err.message) ? notFound() : null;
    case '40001': // serialization_failure
    case '40P01': // deadlock_detected
    case '55P03': // lock_not_available
      return new AppError(409, 'conflict', 'Someone else changed this at the same time. Please try again.');
    default:
      return null;
  }
}

/** Any thrown value → the AppError to send. Unknown errors become 500 `internal`. */
export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (isPgError(err)) return fromPgError(err) ?? internalError();
  return internalError();
}
