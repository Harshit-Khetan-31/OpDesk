-- 007_indexes.sql: indexes chosen from EXPLAIN (ANALYZE, BUFFERS) evidence, plus a patient-search function
-- that lets the trigram index work under Row-Level Security.
-- DBMS concepts: GIN index with pg_trgm operator class (substring / fuzzy search), composite B-tree for an
-- equality + range predicate (leftmost-prefix rule), partial index (WHERE status in …) that also returns rows
-- already sorted (no Sort node, LIMIT stops early), dropping an index made redundant by a composite one,
-- leakproof functions and RLS, SECURITY DEFINER with a fixed search_path.
-- Evidence (before/after plans and timings): docs/RESULTS.md "Index experiments".
-- Queries measured: backend/db/demos/03_explain.sql. Runs as opdesk_owner inside one transaction.

-- =============================================================================================
-- 1. Patient search by name: "%desh%" or a misspelled name.
--    A B-tree cannot answer ILIKE '%…%' (no fixed prefix). A GIN index over the name's trigrams can.
-- =============================================================================================
create index patients_full_name_trgm_idx on patients using gin (full_name gin_trgm_ops);

-- Why a function: under the tenant policy (clinic_id = app_clinic_id()) the planner must evaluate the policy
-- before any operator that is not LEAKPROOF, so a non-leakproof operator cannot leak rows of other clinics
-- through an error or a side effect. ILIKE (texticlike) and % (similarity_op) are not leakproof, so the
-- trigram index can never be used as an index condition for opdesk_app: the query falls back to scanning
-- the clinic's rows (measured in RESULTS.md). This function runs as the owner, whose SELECT policies combine
-- to "true" (patients_owner_read, 006), so the planner may use the index. Tenant isolation is then done by
-- the explicit `p.clinic_id = app_clinic_id()` below: no clinic context, no rows.
create function search_patients_by_name(p_query text, p_limit integer default 20)
returns table (id bigint, mrn text, full_name text, phone text, date_of_birth date, score real)
  language sql
  stable
  security definer
  set search_path = public, pg_temp
  as $$
  -- Substring match (what reception types: "desh", "kumar"), best trigram similarity first.
  -- The term is an expression of p_query (not a CTE column) so the planner sees a per-execution constant
  -- and can put it into the Bitmap Index Scan's condition. LIKE wildcards in the input are escaped, so a
  -- typed % or _ is matched literally.
  -- Not added: "OR full_name % term" (typo tolerance). Measured on the seed it turned a 0.65 ms search into
  -- 14 ms: a 5-letter fragment shares trigrams with ~500 names, and each one must be rechecked.
  select p.id, p.mrn, p.full_name, p.phone, p.date_of_birth,
         similarity(p.full_name, btrim(p_query)) as score
    from patients p
   where p.clinic_id = app_clinic_id()
     and length(btrim(p_query)) >= 2
     and p.full_name ilike '%' || replace(replace(replace(btrim(p_query), '\', '\\'), '%', '\%'), '_', '\_') || '%'
   order by score desc, p.full_name
   limit least(greatest(coalesce(p_limit, 20), 1), 50)
$$;

revoke execute on function search_patients_by_name(text, integer) from public;
grant execute on function search_patients_by_name(text, integer) to opdesk_app;

-- =============================================================================================
-- 2. Revenue for a date range: payments of one clinic with paid_at in [from, to).
--    Before: payments_clinic_idx (clinic_id) found every payment of the clinic, then filtered on paid_at.
--    A composite (clinic_id, paid_at) turns both into one index range: equality column first, range second.
-- =============================================================================================
create index payments_clinic_paid_at_idx on payments (clinic_id, paid_at);

-- payments_clinic_idx (clinic_id) is now redundant: clinic_id is the leading column of the composite, so the
-- RLS filter (clinic_id = app_clinic_id()) can use the new index alone. One index fewer to update per payment.
drop index payments_clinic_idx;

-- =============================================================================================
-- 3. Outstanding invoices, oldest first.
--    Only ~12% of invoices are still open. A partial index stores just those rows, already ordered by
--    issued_at, so "order by issued_at limit 50" reads the first 50 entries and stops (no Sort node).
--    The WHERE list matches v_outstanding_invoices (006) exactly, or the planner cannot use it.
-- =============================================================================================
create index invoices_open_issued_idx on invoices (clinic_id, issued_at)
  where status in ('issued', 'partially_paid');

-- 4. A doctor's day list (doctor_id, visit_date, order by token_no) needs no new index: the unique constraint
--    appointments_token_uniq (doctor_id, visit_date, token_no) from 002 already serves it. RESULTS.md shows
--    the plan with and without it.
