-- analytics/period: turns the optional ?from / ?to into the exact period and the previous period, in the
-- clinic's own timezone.
-- Params: $1 from date or null, $2 to date or null (both inclusive).
-- Rules (contracts/API.md "Analytics"): `to` defaults to today in clinics.timezone, `from` defaults to to - 29
-- days (so the default window is the last 30 days, today included), and the previous period has the same
-- number of days and ends the day before `from`.
-- DBMS concepts: CTE (the defaults are computed once and reused), date arithmetic (date - date = whole days),
-- AT TIME ZONE with a per-tenant timezone read from `clinics` (Row-Level Security leaves exactly one row).
-- The service rejects days < 1 (to before from) and days > 366 with 400; nothing else is computed here.
with t as (
  select coalesce($2::date, (now() at time zone c.timezone)::date) as to_date
    from clinics c
),
f as (
  select t.to_date, coalesce($1::date, t.to_date - 29) as from_date from t
)
select f.from_date::text                      as from_date,
       f.to_date::text                        as to_date,
       (f.to_date - f.from_date + 1)          as days,           -- inclusive length of the period
       (f.from_date - (f.to_date - f.from_date + 1))::text as prev_from,
       (f.from_date - 1)::text                as prev_to
  from f;
