// Static teaching content for /dbms. Every table and number below is taken from docs/NORMALIZATION.md,
// docs/RESULTS.md and docs/DBMS-COVERAGE.md (generated from the real demo scripts and migrations).

export const REGISTER_COLS = ["visit", "date", "token", "patient", "phone", "doctor", "dept", "floor", "fee", "dx", "medicines", "lab tests (prices)", "paid"];
export const REGISTER_ROWS: string[][] = [
  ["101", "2 Nov", "1", "Asha Kulkarni", "9822012345", "Dr. Mehta", "General Medicine", "0", "400", "J06.9", "Dolo 650 1-0-1 ×5d, Cetzine 10 0-0-1 ×5d", "", "400"],
  ["102", "2 Nov", "2", "Imran Shaikh", "9765432100", "Dr. Mehta", "General Medicine", "0", "400", "E11.9", "Glycomet 500 1-0-1 ×30d", "FBS 150, HBA1C 550", "1100"],
  ["103", "2 Nov", "1", "Rohan Deshpande", "9890011223", "Dr. Iyer", "Paediatrics", "1", "500", "A09", "Econorm 250 1-0-1 ×5d, Ondem MD 4 1-0-0 ×3d", "CBC 300", "800"],
  ["105", "3 Nov", "2", "Asha Kulkarni", "9822012345", "Dr. Mehta", "General Medicine", "0", "400", "J06.9", "Azithral 500 1-0-0 ×3d", "CBC 300", "700"],
  ["107", "4 Nov", "1", "Meera Joshi", "9922334455", "Dr. Khan", "General Medicine", "0", "400", "D50.9", "Livogen 1-0-0 ×30d", "CBC 350, FERRITIN 700", "1000"],
  ["108", "5 Nov", "3", "Imran Shaikh", "9765432100", "Dr. Mehta", "General Medicine", "0", "400", "E11.9", "Glycomet 500, Atorva 10", "HBA1C 550", "950"],
];

export const ANOMALIES = [
  { name: "Update anomaly", text: "Dr. Mehta's fee is typed on every one of her rows. Raising it means editing each row; miss one and the register disagrees with itself." },
  { name: "Insert anomaly", text: "A new doctor cannot be recorded until she sees a patient, because the doctor only exists inside a visit row." },
  { name: "Delete anomaly", text: "Delete Kavya Nair's only visit and the register forgets that Paediatrics is on floor 1." },
];

export const FDS: { fd: string; meaning: string; violations: string }[] = [
  { fd: "visit_no → every other column", meaning: "a visit is one line of the register", violations: "0" },
  { fd: "(doctor, date, token) → visit_no", meaning: "token numbers restart each day for each doctor", violations: "0" },
  { fd: "patient_phone → name, address", meaning: "the patient's own details", violations: "0" },
  { fd: "doctor_name → dept, fee", meaning: "the doctor's own details", violations: "0" },
  { fd: "dept → floor", meaning: "where the department sits", violations: "0" },
  { fd: "diagnosis_code → diagnosis", meaning: "ICD code to title", violations: "0" },
  { fd: "lab_code → price_charged", meaning: "does NOT hold: CBC was charged 300 and later 350", violations: "1 (CBC)" },
];

export const STEPS: { id: string; title: string; rule: string; did: string; result: string[] }[] = [
  {
    id: "1nf", title: "First normal form",
    rule: "Every column holds one value; no lists in a cell.",
    did: "medicines, lab tests and lab prices were comma lists. Medicines became one row per (visit, line). Lab tests became a second, independent table, because putting both lists in one table would pair every medicine with every test (2 × 2 = 4 rows for a visit with 2 and 2). Allergies follow the same rule: patient_allergies(patient_id, allergen).",
    result: ["register_1nf (14 rows): (visit_no, line_no) → medicine, frequency, days", "visit_labs: (visit_no, lab_code) → price_charged", "patient_allergies: (patient_id, allergen)"],
  },
  {
    id: "2nf", title: "Second normal form",
    rule: "No column depends on only part of a composite key.",
    did: "In (visit_no, line_no) the visit columns (patient, doctor, fee …) depend on visit_no alone. They move to a visits table; the medicine lines keep only what depends on the whole key.",
    result: ["visits: visit_no → date, token, patient, doctor, diagnosis, paid", "prescription_items: (prescription_id, line_no) → medicine, dose, frequency, days", "price_charged stays with (visit, lab test): it is a fact about that visit (see the price-change row)"],
  },
  {
    id: "3nf", title: "Third and Boyce-Codd normal form",
    rule: "Non-key columns depend on the key, the whole key, and nothing but the key.",
    did: "visit_no → doctor → department → floor is a chain. Each link becomes its own table, referenced by key. Every determinant in the final tables is a candidate key, so BCNF holds too.",
    result: ["patients (phone is not the key: families share phones; OPDesk uses id + a per-clinic MRN)", "doctors → departments (floor lives once, on the department)", "icd_codes: code → title"],
  },
];

export const LOSSLESS = [
  { label: "Original register", value: "10 rows" },
  { label: "A lossy split (patient/doctor pair only)", value: "16 rows: 6 spurious" },
  { label: "Join of the 3NF tables", value: "10 rows, 0 only in original, 0 only in rebuilt (EXCEPT ALL both ways)" },
];

export interface Concept { area: string; concept: string; where: string }
export const CONCEPTS: Concept[] = [
  { area: "ER model", concept: "Weak entity, ISA, multivalued attribute", where: "prescription_items, invoice_items (key = parent + line_no) · users → doctors · patient_allergies" },
  { area: "Integrity", concept: "Same-clinic composite foreign keys", where: "(clinic_id, patient_id) → patients (clinic_id, id) on every tenant table" },
  { area: "Integrity", concept: "CHECK, UNIQUE, partial unique index, exclusion constraint", where: "patients_phone_chk · consultation_diagnoses_one_primary_uniq · appointments_no_overlap_excl (no double-booking)" },
  { area: "Security", concept: "Row-Level Security, forced for the table owner", where: "one policy per tenant table: clinic_id = app_clinic_id(); the API connects as opdesk_app, never the owner" },
  { area: "Triggers", concept: "BEFORE / AFTER row triggers", where: "invoices_total, invoice_recalc, payment_apply (overpayment), queue_notify (LISTEN/NOTIFY), audit_row_change" },
  { area: "Functions", concept: "PL/pgSQL, SECURITY DEFINER", where: "book_appointment (row lock + exclusion) · set_appointment_status (state machine) · generate_opd_invoice · discharge_patient · search_patients" },
  { area: "Queries", concept: "Joins, subqueries, LATERAL, window functions", where: "backend/db/queries/** · v_top_diagnoses uses rank() OVER (PARTITION BY month)" },
  { area: "Queries", concept: "UNION ALL, EXCEPT ALL", where: "patient timeline (5 tables into one list) · the lossless-join proof" },
  { area: "Views", concept: "Views, materialized view, privacy-safe views", where: "v_* (security_invoker) · mv_monthly_clinic_stats · ai_* (no names or phones)" },
  { area: "Performance", concept: "Indexes with EXPLAIN evidence", where: "GIN trigram, partial and composite indexes; before/after plans in docs/RESULTS.md" },
  { area: "Concurrency", concept: "Row locks, SKIP LOCKED, exclusion", where: "20 parallel bookings → 1 × 201 + 19 × 409 · call-next lock · payments lock the invoice" },
  { area: "Transactions", concept: "Atomic multi-step writes", where: "consultation + diagnoses · prescription replace · complete visit + invoice · discharge + invoice" },
];
