# Normalization: from the paper OPD register to OPDesk

Every step below runs as real SQL in [`backend/db/demos/01_normalization.sql`](../backend/db/demos/01_normalization.sql). Each example row and count in this file comes from that script's output.

```powershell
# from the opdesk folder; builds a throw-away `demo` schema in opdesk_test
powershell -ExecutionPolicy Bypass -File backend/db/demos/run-demo.ps1 01_normalization.sql
```

## 0. The starting point: the paper register
Every Indian clinic keeps a register with one line per visit. Typed into a single table it becomes:

`register(visit_no, visit_date, token, patient_name, patient_phone, patient_age, patient_address, doctor_name, doctor_dept, dept_floor, doctor_fee, diagnosis_code, diagnosis, medicines, lab_tests, lab_prices, amount_paid, payment_mode)`

Here are the 10 demo rows, with some columns hidden to fit the page:

| visit_no | visit_date | token | patient_name | patient_phone | doctor_name | doctor_dept | dept_floor | doctor_fee | diagnosis_code | medicines | lab_tests | lab_prices | amount_paid |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 101 | 2026-11-02 | 1 | Asha Kulkarni | 9822012345 | Dr. Mehta | General Medicine | 0 | 400 | J06.9 | Dolo 650 1-0-1 x5d, Cetzine 10 0-0-1 x5d | | | 400 |
| 102 | 2026-11-02 | 2 | Imran Shaikh | 9765432100 | Dr. Mehta | General Medicine | 0 | 400 | E11.9 | Glycomet 500 1-0-1 x30d | FBS, HBA1C | 150, 550 | 1100 |
| 103 | 2026-11-02 | 1 | Rohan Deshpande | 9890011223 | Dr. Iyer | Paediatrics | 1 | 500 | A09 | Econorm 250 1-0-1 x5d, Ondem MD 4 1-0-0 x3d | CBC | 300 | 800 |
| 104 | 2026-11-03 | 1 | Suresh Patil | 9850098500 | Dr. Rao | Orthopaedics | 1 | 600 | M17.9 | Zerodol SP 1-0-1 x7d, Pan 40 1-0-0 x7d | XR-KNEE | 450 | 1050 |
| 105 | 2026-11-03 | 2 | Asha Kulkarni | 9822012345 | Dr. Mehta | General Medicine | 0 | 400 | J06.9 | Azithral 500 1-0-0 x3d | CBC | 300 | 700 |
| 106 | 2026-11-04 | 1 | Kavya Nair | 9545123456 | Dr. Iyer | Paediatrics | 1 | 500 | J06.9 | Calpol 250 1-1-1 x3d | | | 500 |
| 107 | 2026-11-04 | 1 | Meera Joshi | 9922334455 | Dr. Khan | General Medicine | 0 | 400 | D50.9 | Livogen 1-0-0 x30d | CBC, FERRITIN | 350, 700 | 1000 |
| 108 | 2026-11-05 | 3 | Imran Shaikh | 9765432100 | Dr. Mehta | General Medicine | 0 | 400 | E11.9 | Glycomet 500 1-0-1 x30d, Atorva 10 0-0-1 x30d | HBA1C | 550 | 950 |
| 109 | 2026-11-05 | 1 | Suresh Patil | 9850098500 | Dr. Rao | Orthopaedics | 1 | 600 | M17.9 | Zerodol SP 1-0-1 x5d | | | 600 |
| 110 | 2026-11-06 | 2 | Meera Joshi | 9922334455 | Dr. Khan | General Medicine | 0 | 400 | D50.9 | Livogen 1-0-0 x30d | CBC | 350 | 750 |

What the data deliberately includes:
- **Repeat patients:** Asha visits twice (101, 105), and so do Imran, Suresh and Meera.
- **A doctor on many rows:** Dr. Mehta appears in 4 rows.
- **Lists in one cell:** `medicines`, `lab_tests` and `lab_prices` each hold a comma list.
- **A price change:** CBC was charged 300 in visits 103 and 105, and 350 from visit 107 on.
- **A part payment:** visit 107 cost 400 + 350 + 700 = 1450, but only 1000 was paid. So `amount_paid` is a recorded fact, not something that can be computed.

**Assumptions in this demo.** One patient per mobile number, and doctor and department names are unique. In a real clinic, family members often share one phone, so OPDesk uses a surrogate `id` plus a per-clinic `mrn` instead (see §9). The register records **age** at the visit; OPDesk stores `date_of_birth` and computes age, because a stored age goes out of date.

## 1. Functional dependencies
An FD `X → Y` means that two rows with the same `X` always have the same `Y`. The script tests each FD against the data: it groups by `X` and counts the groups where `Y` has more than one value.

| # | Functional dependency | Meaning | Violations in data |
|---|---|---|---|
| F1 | `visit_no → visit_date, token, patient_phone, patient_age, doctor_name, diagnosis_code, amount_paid, payment_mode` | a visit is one line of the register | 0 |
| F2 | `(doctor_name, visit_date, token) → visit_no` | token numbers restart each day for each doctor | 0 |
| F3 | `patient_phone → patient_name, patient_address` | the patient's own details | 0 |
| F4 | `doctor_name → doctor_dept, doctor_fee` | the doctor's own details | 0 |
| F5 | `doctor_dept → dept_floor` | where the department sits | 0 |
| F6 | `diagnosis_code → diagnosis` | ICD code to title | 0 |
| F7 | `(visit_no, medicine line) → medicine, frequency, days` | one prescribed line (after 1NF) | n/a |
| F8 | `(visit_no, lab_code) → price_charged` | the price charged for that test at that visit (after 1NF) | n/a |
| ✗ | `lab_code → price_charged` | **does not hold**: CBC was charged both 300 and 350 | 1 (CBC) |

Script output:
```
                       fd                       | violations
------------------------------------------------+------------
 visit_no -> every other column                 |          0
 patient_phone -> patient_name, patient_address |          0
 doctor_name -> doctor_dept, doctor_fee         |          0
 doctor_dept -> dept_floor                      |          0
 diagnosis_code -> diagnosis                    |          0
 (doctor_name, visit_date, token) -> visit_no   |          0
```

**Candidate keys of the register:** `visit_no`, and `(doctor_name, visit_date, token)`. `visit_no` is the primary key.

**Transitive chains** in the register: `visit_no → patient_phone → patient_name`, `visit_no → doctor_name → doctor_dept → dept_floor`, and `visit_no → diagnosis_code → diagnosis`.

A data check can only show that an FD is *broken*. It cannot prove that an FD always holds. FDs are statements about the real world, such as "a department has one floor"; the data check only confirms that our sample does not contradict them.

## 2. Anomalies in the register
Script output:
```
                         anomaly                          | rows_touched
----------------------------------------------------------+--------------
 update: Dr. Mehta's fee is written in                    |            4
 update: the General Medicine floor is written in         |            6
 delete: Orthopaedics + its floor + Dr. Rao exist only in |            2
```

- **Update anomaly.** Dr. Mehta's fee of 400 is written in 4 rows (101, 102, 105, 108). Raising it to 450 means updating all 4, and if one is missed the register shows two fees for one doctor. The General Medicine floor is written 6 times.
- **Insert anomaly.** Say Dr. Sen joins Dermatology on floor 2. Dr. Sen can't be added until they see a patient, because every row needs a `visit_no` (the primary key cannot be null) and a patient. A new lab test with no orders yet can't be recorded either.
- **Delete anomaly.** If visits 104 and 109 are deleted (for example, entered by mistake), the clinic forgets that Orthopaedics exists, which floor it's on, and that Dr. Rao charges 600.

## 3. First normal form (1NF)
**Rule:** every column holds one atomic value, and there are no repeating groups.

The register breaks this rule three times: `medicines`, `lab_tests` and `lab_prices` are lists. A query such as "how many patients got Glycomet?" would need string matching, and nothing stops `lab_tests` and `lab_prices` from having different lengths.

**Medicines** are flattened into one row per (visit, medicine line). The visit columns repeat for now. Key: `(visit_no, line_no)`.

`register_1nf` (14 rows, some columns shown):

| visit_no | line_no | patient_name | doctor_name | doctor_fee | medicine | frequency | days |
|---|---|---|---|---|---|---|---|
| 101 | 1 | Asha Kulkarni | Dr. Mehta | 400.00 | Dolo 650 | 1-0-1 | 5 |
| 101 | 2 | Asha Kulkarni | Dr. Mehta | 400.00 | Cetzine 10 | 0-0-1 | 5 |
| 102 | 1 | Imran Shaikh | Dr. Mehta | 400.00 | Glycomet 500 | 1-0-1 | 30 |
| 103 | 1 | Rohan Deshpande | Dr. Iyer | 500.00 | Econorm 250 | 1-0-1 | 5 |
| 103 | 2 | Rohan Deshpande | Dr. Iyer | 500.00 | Ondem MD 4 | 1-0-0 | 3 |
| 108 | 2 | Imran Shaikh | Dr. Mehta | 400.00 | Atorva 10 | 0-0-1 | 30 |
| … | | | | | | | |

**Lab tests** are a *second, independent* repeating group. If they were flattened into the same table, a visit with 2 medicines and 2 tests would need 2 × 2 = 4 rows, and every medicine would be paired with every test even though they have nothing to do with each other. That is a multivalued dependency (`visit_no →→ medicine`, `visit_no →→ lab_code`), the problem fourth normal form (4NF) addresses. So the lab group moves straight into its own table: `visit_labs(visit_no, lab_code, price_charged)`, key `(visit_no, lab_code)`, 9 rows.

| visit_no | lab_code | price_charged |
|---|---|---|
| 102 | FBS | 150.00 |
| 102 | HBA1C | 550.00 |
| 103 | CBC | 300.00 |
| 105 | CBC | 300.00 |
| 107 | CBC | 350.00 |
| 107 | FERRITIN | 700.00 |
| … | | |

**Allergies** work the same way in OPDesk: a patient's allergies are a multivalued attribute, so they go into `patient_allergies(patient_id, allergen)` rather than a comma list.

Every column is now atomic, so 1NF is reached. All three anomalies are still there, though: Dr. Mehta's fee now appears in 6 rows.

## 4. Second normal form (2NF)
**Rule:** 1NF, and every non-key column depends on the *whole* of every candidate key, not on part of it (no partial dependencies).

- `register_1nf` has the composite key `(visit_no, line_no)`. But `patient_name`, `doctor_fee`, `diagnosis` and every other visit column depend on **`visit_no` alone** (F1, plus the chains through it). Those are partial dependencies.
  Fix: split it into
  - `visits_2nf(visit_no, visit_date, token, patient_*, doctor_*, dept_floor, diagnosis_*, amount_paid, payment_mode)`: 10 rows, key `visit_no`
  - `visit_medicines(visit_no, line_no, medicine, frequency, days)`: 14 rows, key `(visit_no, line_no)`. `frequency` and `days` depend on the whole key (F7).
- `visit_labs(visit_no, lab_code, price_charged)`: one might think `price_charged` depends on `lab_code` alone. The data shows otherwise (✗ in §1):
  ```
   lab_code |  prices_seen
  ----------+----------------
   CBC      | 300.00, 350.00
  ```
  The price charged depends on the test **and** the visit (F8), which is a full dependency. So `visit_labs` is already in 2NF and stays as it is.

The script fills `visits_2nf` with `select distinct … from register_1nf`. If any `visit_no` carried two different values for a visit column, the primary key would reject the insert. So the insert itself checks F1.

`visits_2nf` is in 2NF but not 3NF: it still repeats Dr. Mehta's fee 4 times.

## 5. Third normal form (3NF)
**Rule:** 2NF, and no non-key column depends on another non-key column (no transitive dependencies). Put formally: for every FD `X → A`, either `X` is a superkey or `A` is part of a candidate key.

`visits_2nf` has four transitive chains, and each one becomes its own table:

| Transitive chain | New table (key) | Rows |
|---|---|---|
| `visit_no → patient_phone → patient_name, patient_address` (F3) | `patients(phone PK, name, address)` | 6 |
| `visit_no → doctor_name → doctor_dept, doctor_fee` (F4) | `doctors(name PK, department FK, fee)` | 4 |
| `doctor_name → doctor_dept → dept_floor` (F5) | `departments(name PK, floor)` | 3 |
| `visit_no → diagnosis_code → diagnosis` (F6) | `icd_codes(code PK, title)` | 5 |

What remains of the visit is `visits(visit_no PK, visit_date, token, patient_phone FK, patient_age, doctor_name FK, diagnosis_code FK, amount_paid, payment_mode, unique (doctor_name, visit_date, token))`: 10 rows.

The child tables get catalogs too: `medicines(name PK)` (11 rows) and `lab_tests(code PK, current_price)` (5 rows, where `current_price` is the latest price charged, so CBC = 350).

After the split, each fact is stored once (script output):
```
   name    |  fee   |    department    | floor
-----------+--------+------------------+-------
 Dr. Iyer  | 500.00 | Paediatrics      |     1
 Dr. Khan  | 400.00 | General Medicine |     0
 Dr. Mehta | 400.00 | General Medicine |     0
 Dr. Rao   | 600.00 | Orthopaedics     |     1
```
- **Update anomaly gone:** Dr. Mehta's fee is one row, and the General Medicine floor is one row.
- **Insert anomaly gone:** Dr. Sen and Dermatology can be inserted into `doctors` and `departments` with no visit.
- **Delete anomaly gone:** deleting visits 104 and 109 leaves Orthopaedics and Dr. Rao untouched.

## 6. BCNF check
**Rule:** for every non-trivial FD `X → Y`, `X` is a superkey. This is stricter than 3NF, which also allows `Y` to be part of a candidate key.

| Final table | Its FDs | Is every determinant a key? |
|---|---|---|
| `departments(name, floor)` | `name → floor` | yes |
| `doctors(name, department, fee)` | `name → department, fee` | yes |
| `patients(phone, name, address)` | `phone → name, address` | yes |
| `icd_codes(code, title)` | `code → title` | yes |
| `visits(visit_no, …)` | `visit_no → all`; `(doctor_name, visit_date, token) → visit_no` | yes: both are candidate keys |
| `visit_medicines(visit_no, line_no, medicine, frequency, days)` | `(visit_no, line_no) → rest` | yes |
| `visit_labs(visit_no, lab_code, price_charged)` | `(visit_no, lab_code) → price_charged` | yes |
| `medicines(name)`, `lab_tests(code, current_price)` | `name → ∅`, `code → current_price` | yes |

All tables are in **BCNF**.

**Two candidate keys are still fine.** OPDesk's `doctors` table has `user_id` (PK) and `(clinic_id, medical_reg_no)` (unique), and each one determines the whole row. BCNF only requires every determinant to be *a* candidate key, not *the* primary key. The same holds for `visits` above and for `appointments`, where `id` and `(doctor_id, visit_date, token_no)` are both keys.

**A design that would be 3NF but not BCNF**, and which we avoided: `patient_doctor(patient, department, doctor)` with the rules "a patient has one regular doctor per department" (`(patient, department) → doctor`) and "each doctor belongs to one department" (`doctor → department`). Here `doctor` is not a superkey, so the table breaks BCNF. Because `department` is part of the key `(patient, department)`, it still passes 3NF. The cost is that a doctor's department is repeated for each of their patients. OPDesk keeps `department_id` on `doctors` only, so this table never exists.

## 7. Deliberate copies (not redundancy)
- **`lab_order_items.price_at_order` and `invoice_items.unit_price`** copy the catalog price at the time of the visit. As §4 showed, `lab_code → price` is *not* an FD over time: CBC cost 300 for visits 103 and 105 and 350 later. The price charged depends on `(order, test)`, so it is a separate fact with its own meaning. Without the copy, raising a price in `lab_tests` would rewrite every old bill. The demo's `visit_labs.price_charged` next to `lab_tests.current_price` is the same pattern.
- **`invoice_items.amount`** is a `generated always as (quantity * unit_price) stored` column. It is derived, but the database computes it, so it can't drift from the columns it comes from.
- **`invoices.subtotal`/`total`** are kept by the `invoice_recalc` trigger, so lists and dashboards don't have to sum the lines every time. The trigger is the only writer.
- **`appointments.visit_date`** could be derived from `slot_start` in the clinic's timezone. It is stored because the unique index `(doctor_id, visit_date, token_no)` needs a plain column, and an index expression cannot read the timezone from `clinics`. `book_appointment` is the only writer.

What OPDesk does **not** copy: `doctor_id` and `patient_id` are not stored on `consultations`, `prescriptions` or `lab_orders`. They follow from `consultation → appointment → doctor, patient`. Storing them again would add the transitive dependency `consultation → appointment → doctor`, which breaks 3NF, and the two copies could disagree.

## 8. Lossless join proof
A decomposition of `R` into `R1` and `R2` is **lossless** if `R1 ⋈ R2 = R`. The test is that the shared columns are a key of at least one side: `R1 ∩ R2 → R1` or `R1 ∩ R2 → R2`.

**Lossy counterexample (section 6 of the script).** Split the visits into `(visit_no, doctor_name)` and `(doctor_name, patient_phone)`. The shared column `doctor_name` is not a key of either side: Dr. Mehta has 4 visits and 2 patients, so joining back gives 4 × 2 = 8 rows for him.
```
 real_visits | rows_after_join | spurious_rows
-------------+-----------------+---------------
          10 |              16 |             6
```
The join brings back *more* rows than were stored (spurious tuples), and nothing shows which of them are real. That is information lost.

**Our decomposition is lossless.** Every split shared a column that is a key on one side: `visit_no` (visits ↔ visit_medicines, visit_labs), `patient_phone` (key of patients), `doctor_name` (key of doctors), `doctor_dept` (key of departments) and `diagnosis_code` (key of icd_codes). The view `demo.register_rebuilt` joins them back. Medicines and labs are aggregated with `string_agg(… order by …)` inside `lateral` subqueries first, so joining two one-to-many tables can't multiply the rows. The proof uses `EXCEPT ALL`, which compares as multisets, in both directions:
```
 original_rows | rebuilt_rows | only_in_original | only_in_rebuilt
---------------+--------------+------------------+-----------------
            10 |             10 |                0 |               0
```
The rebuilt register is identical to the original in every column, including the comma lists and the `NULL` lab cells for visits 101, 106 and 109.

## 9. Final mapping to OPDesk
The demo stops at the textbook result. OPDesk then adds surrogate keys, tenancy and the rest of the hospital flow:

| Register column | Demo 3NF table.column | OPDesk table.column |
|---|---|---|
| visit_no | visits.visit_no | `appointments.id` |
| visit_date | visits.visit_date | `appointments.visit_date` (+ `slot_start`, `slot_end`) |
| token | visits.token | `appointments.token_no` (unique per doctor + day) |
| patient_name | patients.name | `patients.full_name` |
| patient_phone | patients.phone (PK) | `patients.phone` (not a key: families share phones; the key is `patients.id`, shown to staff as `mrn`) |
| patient_age | visits.patient_age | derived from `patients.date_of_birth` |
| patient_address | patients.address | `patients.address_line`, `city`, `pincode` |
| doctor_name | doctors.name (PK) | `users.full_name` via `doctors.user_id` (ISA specialization) |
| doctor_dept | doctors.department | `doctors.department_id → departments.id` |
| dept_floor | departments.floor | `departments.description` (OPDesk records `doctors.room_label` instead) |
| doctor_fee | doctors.fee | `doctors.consultation_fee`, copied to `invoice_items.unit_price` when billed |
| diagnosis_code, diagnosis | icd_codes.code, title | `consultation_diagnoses.icd_code → icd_codes(code, title)` (many per consultation, one `is_primary`) |
| medicines (list) | visit_medicines + medicines | `prescriptions` → `prescription_items(line_no, medicine_id, dose, frequency, duration_days)` → `medicines` |
| lab_tests (list) | visit_labs.lab_code → lab_tests | `lab_orders` → `lab_order_items(lab_test_id)` → `lab_tests` |
| lab_prices (list) | visit_labs.price_charged | `lab_order_items.price_at_order` |
| amount_paid | visits.amount_paid | `payments.amount` (many payments per invoice) against `invoices.total` |
| payment_mode | visits.payment_mode | `payments.method` (enum `payment_method`) |
| — | — | `clinic_id` on every tenant table, with RLS (multi-tenancy, not part of normalization) |
