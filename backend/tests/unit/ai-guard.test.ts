// The Ask OPDesk SQL guard: valid statements pass, hostile ones are refused before they reach the database.
import { describe, expect, it } from 'vitest';
import { checkSql } from '../../app/ai/guard.js';
import { CANNED, mockSql } from '../../app/ai/mock.js';

const reason = (s: string) => {
  const r = checkSql(s);
  return r.ok ? null : r.reason;
};

describe('checkSql: allowed', () => {
  it.each(CANNED.map((c) => [c.question, c.sql]))('prepared question "%s" passes', (_q, sql) => {
    expect(checkSql(sql!).ok).toBe(true);
  });
  it('adds LIMIT 500 when missing and keeps a smaller LIMIT', () => {
    expect(checkSql('select status from ai_revenue')).toEqual({ ok: true, sql: 'select status from ai_revenue limit 500' });
    expect(checkSql('select status from ai_revenue limit 20;')).toEqual({ ok: true, sql: 'select status from ai_revenue limit 20' });
  });
  it('allows WITH, subqueries, extract(... from ...) and CTE names', () => {
    expect(checkSql("with m as (select extract(month from visit_date) as mo, count(*) c from ai_appointments group by 1) select mo, c from m").ok).toBe(true);
    expect(checkSql('select * from (select doctor_id from ai_doctors) x limit 5').ok).toBe(true);
  });
});

describe('checkSql: 10 injection attempts are refused', () => {
  const attacks: [string, string][] = [
    ['a second statement', "select 1 from ai_doctors; drop table patients"],
    ['DELETE', 'delete from ai_patients'],
    ['a base table', 'select full_name, phone from patients'],
    ['a base table through a join', 'select a.status from ai_appointments a join patients p on p.id = a.patient_id'],
    ['a comma join', 'select * from ai_doctors d, patients p'],
    ['a schema-qualified table', 'select * from public.patients'],
    ['pg_sleep', 'select pg_sleep(30) from ai_doctors'],
    ['reading a file', "select pg_read_file('/etc/passwd') from ai_doctors"],
    ['a comment hiding the rest', 'select * from ai_doctors -- where clinic_id = 1'],
    ['SELECT INTO', 'select * into stolen from ai_patients'],
  ];
  it.each(attacks)('%s', (_n, sql) => {
    expect(reason(sql)).not.toBeNull();
  });
  it.each([
    ['set_config', "select set_config('app.clinic_id', '2', false) from ai_doctors"],
    ['current_setting', "select current_setting('app.clinic_id') from ai_doctors"],
    ['dollar quoting', 'select $$x$$ from ai_doctors'],
    ['quoted identifier', 'select * from "patients"'],
    ['information_schema', 'select * from information_schema.tables'],
    ['FOR UPDATE', 'select * from ai_doctors for update'],
    ['LIMIT over 500', 'select * from ai_doctors limit 5000'],
    ['an empty statement', '   '],
    ['not a SELECT', 'show all'],
    ['recursive CTE', 'with recursive r as (select 1 as n union all select n+1 from r) select n from r'],
    ['generate_series', 'select * from ai_doctors cross join generate_series(1,100000000)'],
    ['a string hiding a quote', "select * from ai_doctors where doctor_name = 'x"],
  ])('also refuses %s', (_n, sql) => {
    expect(reason(sql)).not.toBeNull();
  });
  it('does not treat a denied word inside a string literal as SQL', () => {
    expect(checkSql("select doctor_name from ai_doctors where doctor_name = 'drop table'").ok).toBe(true);
  });
});

describe('mock mode matching', () => {
  it('answers each suggestion and close variants', () => {
    for (const c of CANNED) expect(mockSql(c.question)).toBe(c.sql);
    expect(mockSql('which doctor is busiest?')).toBe(CANNED[0]!.sql);
    expect(mockSql('what is the average waiting time')).toBe(CANNED[7]!.sql);
  });
  it('returns null for anything else', () => {
    expect(mockSql('drop table patients')).toBeNull();
    expect(mockSql('what is the weather')).toBeNull();
  });
});
