// Migration 007: the indexes exist with the right definitions, and search_patients_by_name() (SECURITY DEFINER,
// so RLS does not filter it) keeps clinics apart through its own clinic_id filter and escapes LIKE wildcards.
// Plans and timings are not asserted here (they depend on data size); they are in docs/RESULTS.md.
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appClient, createClinic, inClinic, ownerClient } from '../helpers/db.js';
import { createPatient } from '../helpers/fixtures.js';

let owner: pg.Client;
let app: pg.Client;
let clinic: string;
let otherClinic: string;

interface Hit { id: string; full_name: string; score: number }

const search = (clinicId: string, term: string, limit?: number) =>
  inClinic(app, clinicId, async () =>
    (await app.query<Hit>('select id, full_name, score from search_patients_by_name($1, $2)', [term, limit ?? null])).rows);

beforeAll(async () => {
  owner = await ownerClient();
  app = await appClient();
  clinic = await createClinic(owner, `idx-${Date.now()}`);
  otherClinic = await createClinic(owner, `idx-o-${Date.now()}`);
  for (const name of ['Swarnalata Deshpande', 'Rohit Deshmukh', 'Meena Iyer', 'Asha 100% Kulkarni']) {
    await createPatient(app, clinic, name);
  }
  // Same surname in the other clinic: must never come back for `clinic`.
  await createPatient(app, otherClinic, 'Kavita Deshpande');
});

afterAll(async () => {
  await app.end();
  await owner.end();
});

describe('007 indexes', () => {
  it('creates the trigram, composite and partial indexes and drops the redundant one', async () => {
    const { rows } = await owner.query<{ indexname: string; indexdef: string }>(
      `select indexname, indexdef from pg_indexes
        where schemaname = 'public' and tablename in ('patients', 'payments', 'invoices')`);
    const def = (n: string) => rows.find((r) => r.indexname === n)?.indexdef;
    expect(def('patients_full_name_trgm_idx')).toMatch(/USING gin \(full_name gin_trgm_ops\)/);
    expect(def('payments_clinic_paid_at_idx')).toMatch(/btree \(clinic_id, paid_at\)/);
    expect(def('invoices_open_issued_idx')).toMatch(/btree \(clinic_id, issued_at\) WHERE \(status = ANY/);
    expect(def('payments_clinic_idx')).toBeUndefined();
  });
});

describe('search_patients_by_name()', () => {
  it('finds substrings case-insensitively, best match first', async () => {
    const hits = await search(clinic, 'desh');
    expect(hits.map((h) => h.full_name).sort()).toEqual(['Rohit Deshmukh', 'Swarnalata Deshpande']);
    const best = await search(clinic, 'deshpande');
    expect(best[0]!.full_name).toBe('Swarnalata Deshpande');
  });

  it("never returns another clinic's patients", async () => {
    expect((await search(clinic, 'deshpande')).map((h) => h.full_name)).toEqual(['Swarnalata Deshpande']);
    expect((await search(otherClinic, 'deshpande')).map((h) => h.full_name)).toEqual(['Kavita Deshpande']);
  });

  it('returns nothing without a clinic context', async () => {
    const { rows } = await app.query("select * from search_patients_by_name('desh')");
    expect(rows).toHaveLength(0);
  });

  it('treats % and _ in the input as literal characters', async () => {
    expect((await search(clinic, '100%')).map((h) => h.full_name)).toEqual(['Asha 100% Kulkarni']);
    expect(await search(clinic, 'e_')).toHaveLength(0); // unescaped, "e_" would match almost every name
    expect(await search(clinic, '%%')).toHaveLength(0);
  });

  it('trims the term, ignores one-letter terms and honours the limit', async () => {
    expect(await search(clinic, 'a')).toHaveLength(0);
    expect(await search(clinic, '  desh  ')).toHaveLength(2);
    expect(await search(clinic, 'desh', 1)).toHaveLength(1);
  });

  it('can be executed by opdesk_app but not by PUBLIC (e.g. opdesk_ai)', async () => {
    const { rows } = await owner.query<{ app: boolean; ai: boolean }>(
      `select has_function_privilege('opdesk_app', 'search_patients_by_name(text, integer)', 'execute') as app,
              has_function_privilege('opdesk_ai',  'search_patients_by_name(text, integer)', 'execute') as ai`);
    expect(rows[0]).toEqual({ app: true, ai: false });
  });
});
