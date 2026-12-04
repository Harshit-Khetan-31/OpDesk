# Lessons

One line per bug we fixed, so it never happens twice: `- <symptom> → <cause> → <rule>`

- (seed) create-next-app refuses a non-empty folder → frontend/ already has CLAUDE.md and tokens.css → scaffold into a temp folder and move the files (T0.4).
- (seed) `pg` returns numeric and bigint as strings → by design → keep money/ids as strings end to end; never `parseFloat` money.
- Migration checksums differ between Windows and Linux checkouts → git autocrlf turns LF into CRLF on Windows → hash the file with \r\n normalised to \n (checksumOf in migrate-lib.ts).
- vitest reports "failed to find the current suite/runner" for every file → only when started from Claude's Git Bash shell (cause not found; PowerShell runs the same suite fine) → run tests through PowerShell (`powershell -Command "Set-Location D:\...ackend; npm test"`) or check.ps1.
- `explain select count(*) from (select some_function(...) from t) x` showed no function call → the planner may drop an unused subquery column → when calling a function for its side effects, reference its result (`count((x.appt).id)`) or loop in PL/pgSQL.
- history.sql section 1 took 50 s inside the seed but 0.6 s alone → tables filled earlier in the same transaction had no planner statistics → run `analyze <tables>` after bulk inserts, before big queries in the same transaction.
- Coming-week query booked nothing → inside `not exists (select 1 from seed_holidays h where h.day = day::date)` the bare `day` resolved to `h.day` → always qualify column names inside correlated subqueries.
- Upcoming bookings stopped after a certain day (one clinic got none) → `where random() < f(cd.day)` was evaluated once per day, not per slot, so whole days passed or failed together → draw `random() as r` in the row-producing select list and filter on `r`.
- Trigram GIN index never used for `ilike '%x%'` as opdesk_app (Seq Scan even with enable_seqscan=off) → under RLS a non-LEAKPROOF operator (texticlike, similarity_op) cannot run before the policy, so it cannot be an index condition → for index-backed search on an RLS table use a SECURITY DEFINER function with its own `clinic_id = app_clinic_id()` filter (D-009); always EXPLAIN as opdesk_app, not as the owner (the owner's `*_owner_read` policies hide the problem).
- A tenant-isolation test through the API pool would have passed with RLS broken → under NODE_ENV=test the pool used DATABASE_URL_TEST, which logs in as opdesk_owner (its `*_owner_read` policies see every clinic) → the API pool always logs in as opdesk_app (test DB = same login, other database); owner URLs only in migration/fixture code, and a test asserts `current_user = opdesk_app`.
- Schedule with a malformed start time reported "end must be after start" too → a zod object-level refine still runs when an inner string field failed its regex → in cross-field refines, check the fields are well-formed before comparing them.
