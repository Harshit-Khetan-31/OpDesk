# Normalization: from the paper OPD register to OPDesk

> Filled in during **T1.2**. This outline tells Claude exactly what to write; replace each _placeholder_ with real content and example rows.

## 0. The starting point: the paper register
Every Indian clinic keeps a register with one line per visit. As a single table:

`register(visit_no, visit_date, token, patient_name, patient_phone, patient_age, patient_address, doctor_name, doctor_dept, dept_floor, doctor_fee, diagnosis, medicines, lab_tests, lab_prices, amount_paid, payment_mode)`

_Placeholder: 6–8 example rows, including a patient with 2 visits, a doctor appearing many times, and `medicines` as a comma list ("Dolo 650 1-0-1 5d, Azithral 500 1-0-0 3d")._

## 1. Functional dependencies
_Placeholder: list FDs, e.g._
- `visit_no → visit_date, token, patient_phone, doctor_name, diagnosis, amount_paid, payment_mode`
- `patient_phone → patient_name, patient_address, patient_dob`  (age is derived: store DOB instead)
- `doctor_name → doctor_dept, doctor_fee`
- `doctor_dept → dept_floor`
- `(visit_no, medicine) → dose, frequency, days`
- `lab_test → lab_price`

## 2. Anomalies in the register
_Placeholder: one real example each of an insert anomaly (can't add a new doctor without a visit), an update anomaly (a doctor's fee changes in 300 rows), and a delete anomaly (deleting the only visit of a department loses its floor)._

## 3. First normal form (1NF)
Remove the multivalued columns (`medicines`, `lab_tests`, `lab_prices`) into their own rows → `visit_medicines`, `visit_labs`. Allergies likewise → `patient_allergies`. _Placeholder: show the tables._

## 4. Second normal form (2NF)
Remove partial dependencies on composite keys (e.g. medicine details that depend only on `medicine`, not on `(visit_no, medicine)`) → `medicines` catalog. _Placeholder._

## 5. Third normal form (3NF)
Remove transitive dependencies: `visit → doctor → department → floor` → `doctors`, `departments`; `visit → patient_phone → patient details` → `patients`. _Placeholder._

## 6. BCNF check
_Placeholder: show every determinant in the final tables is a candidate key. Discuss `doctors(user_id, medical_reg_no)`: both are candidate keys, so it is still BCNF._

## 7. Deliberate copies (not redundancy)
- `lab_order_items.price_at_order` and `invoice_items.unit_price` copy the catalog price **at the time of the visit**. A later price change must not rewrite old bills. These are historical facts with their own meaning.
- `appointments.visit_date` is derivable from `slot_start` in the clinic timezone, but it's stored so the token-number unique index can use a plain column. A CHECK constraint keeps them consistent.

## 8. Lossless join proof
`backend/db/demos/01_normalization.sql` rebuilds the register by joining the decomposed tables and compares it with the original (row-for-row `EXCEPT` both ways returns 0 rows).

## 9. Final mapping
| Register column | OPDesk table.column |
|---|---|
| _placeholder_ | _placeholder_ |
