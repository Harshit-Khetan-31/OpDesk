-- 008_patient_search.sql: the reception search box (T2.4).
-- DBMS concepts: B-tree composite index for an exact lookup under RLS, trigram similarity (pg_trgm `%`
-- operator backed by the GIN index from 007), SECURITY DEFINER with an explicit tenant filter (D-009),
-- keyset pagination with a row-value comparison, PL/pgSQL control flow (staged search).

-- =============================================================================================
-- 1. Exact phone lookup ("9822012345" typed at the desk). Text equality is LEAKPROOF, so unlike ILIKE it
--    may run as an index condition before the RLS policy; (clinic_id, phone) serves the policy's
--    clinic_id = app_clinic_id() and the phone in one index range.
-- =============================================================================================
create index patients_clinic_phone_idx on patients (clinic_id, phone);

-- =============================================================================================
-- 2. search_patients(): one entry point for the search box. The first rule that applies decides:
--      a. an MRN (OPD-000123, any case)      → that MRN exactly              match 'mrn',     score 1
--      b. a 10-digit Indian mobile number     → that phone exactly            match 'phone',   score 1
--      c. names containing the text (ILIKE)   → best trigram similarity first match 'name'
--      d. only if (c) finds nothing: names with similarity >= 0.3 (typos)     match 'similar'
--    Stage (d) is a fallback, not part of (c): 007 measured that OR-ing the `%` test into the substring
--    search makes a short fragment recheck ~500 names (0.65 ms → 14 ms). Typos only cost that when the
--    substring search came back empty.
--
--    Keyset pagination: rows come in (score desc, id desc) order; the caller passes the last row's
--    (score, id) to get the next page. Which stage answers depends only on p_query, never on the cursor,
--    so every page of one search comes from the same stage.
--
--    SECURITY DEFINER for the same reason as search_patients_by_name (007, D-009): under RLS the
--    non-leakproof ILIKE / % cannot use the trigram index. Tenant isolation is the explicit
--    `clinic_id = app_clinic_id()` in every branch; no clinic context → no rows. Only ids and scores come
--    out; the API joins them back to `patients` under RLS for the columns.
--
--    The threshold is pinned on the function (SET clause), so a session setting cannot change the result.
--    pg_trgm defines that setting only once its library is loaded; until then it is an unknown
--    "placeholder" that a non-superuser may not set. Calling any pg_trgm function first loads it.
-- =============================================================================================
select similarity('load', 'pg_trgm');

create function search_patients(
  p_query       text,
  p_limit       integer default 25,
  p_after_score real    default null,
  p_after_id    bigint  default null
)
returns table (id bigint, match text, score real)
  language plpgsql
  stable
  security definer
  set search_path = public, pg_temp
  set pg_trgm.similarity_threshold = 0.3
  as $$
declare
  v_clinic  bigint  := app_clinic_id();
  v_term    text    := btrim(coalesce(p_query, ''));
  v_digits  text;
  v_limit   integer := least(greatest(coalesce(p_limit, 25), 1), 51);  -- the API asks for limit + 1
  v_pattern text;
begin
  if v_clinic is null or length(v_term) < 2 then
    return;
  end if;

  -- a. MRN
  if v_term ~* '^OPD-[0-9]{6,}$' then
    return query
      select p.id, 'mrn'::text, 1::real
        from patients p
       where p.clinic_id = v_clinic and p.mrn = upper(v_term)
         and (p_after_id is null or (1::real, p.id) < (p_after_score, p_after_id))
       order by p.id desc
       limit v_limit;
    return;
  end if;

  -- b. phone: drop spaces / dashes and an Indian country code, then require a full mobile number
  v_digits := regexp_replace(regexp_replace(v_term, '[\s-]', '', 'g'), '^(\+91|91)(?=[0-9]{10}$)', '');
  if v_digits ~ '^[6-9][0-9]{9}$' then
    return query
      select p.id, 'phone'::text, 1::real
        from patients p
       where p.clinic_id = v_clinic and p.phone = v_digits
         and (p_after_id is null or (1::real, p.id) < (p_after_score, p_after_id))
       order by p.id desc
       limit v_limit;
    return;
  end if;

  -- c. substring of the name; LIKE wildcards typed by the user are matched literally
  v_pattern := '%' || replace(replace(replace(v_term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  if exists (select 1 from patients p where p.clinic_id = v_clinic and p.full_name ilike v_pattern) then
    return query
      select s.id, 'name'::text, s.score
        from (select p.id, similarity(p.full_name, v_term) as score
                from patients p
               where p.clinic_id = v_clinic and p.full_name ilike v_pattern) s
       where p_after_id is null or (s.score, s.id) < (p_after_score, p_after_id)
       order by s.score desc, s.id desc
       limit v_limit;
    return;
  end if;

  -- d. typo tolerance: trigram similarity >= pg_trgm.similarity_threshold (0.3, set on this function)
  return query
    select s.id, 'similar'::text, s.score
      from (select p.id, similarity(p.full_name, v_term) as score
              from patients p
             where p.clinic_id = v_clinic and p.full_name % v_term) s
     where p_after_id is null or (s.score, s.id) < (p_after_score, p_after_id)
     order by s.score desc, s.id desc
     limit v_limit;
end
$$;

revoke execute on function search_patients(text, integer, real, bigint) from public;
grant execute on function search_patients(text, integer, real, bigint) to opdesk_app;
