-- 01_normalization.sql
-- DBMS concepts: functional dependencies, update/insert/delete anomalies, 1NF -> 2NF -> 3NF -> BCNF,
-- lossy vs lossless decomposition, natural reconstruction with JOIN + string_agg, EXCEPT ALL.
--
-- Starts from the paper OPD register (one wide row per visit) and decomposes it step by step.
-- Everything lives in a throw-away `demo` schema; the real OPDesk tables are never touched.
-- Safe to re-run: the schema is dropped and rebuilt.
--
-- Run (from the opdesk folder):
--   powershell -ExecutionPolicy Bypass -File backend/db/demos/run-demo.ps1 01_normalization.sql
-- Explained step by step in docs/NORMALIZATION.md.

\set ON_ERROR_STOP on
\pset footer off

begin;

drop schema if exists demo cascade;
create schema demo;

-- =====================================================================================
-- 0. UNF: the paper register, typed into one table exactly as the receptionist writes it
--    medicines  = comma list "<brand> <frequency> x<days>d"
--    lab_tests  = comma list of test codes (alphabetical), lab_prices = matching prices charged
-- =====================================================================================
create table demo.register_unnormalized (
  visit_no        integer       primary key,
  visit_date      date          not null,
  token           smallint      not null,
  patient_name    text          not null,
  patient_phone   text          not null,
  patient_age     smallint      not null,
  patient_address text          not null,
  doctor_name     text          not null,
  doctor_dept     text          not null,
  dept_floor      smallint      not null,
  doctor_fee      numeric(12,2) not null,
  diagnosis_code  text          not null,
  diagnosis       text          not null,
  medicines       text          not null,
  lab_tests       text,
  lab_prices      text,
  amount_paid     numeric(12,2) not null,
  payment_mode    text          not null
);

insert into demo.register_unnormalized values
 (101,'2026-11-02',1,'Asha Kulkarni',  '9822012345',34,'Kothrud, Pune',  'Dr. Mehta','General Medicine',0,400,'J06.9','Acute upper respiratory infection','Dolo 650 1-0-1 x5d, Cetzine 10 0-0-1 x5d',null,null,400,'upi'),
 (102,'2026-11-02',2,'Imran Shaikh',   '9765432100',52,'Camp, Pune',     'Dr. Mehta','General Medicine',0,400,'E11.9','Type 2 diabetes mellitus without complications','Glycomet 500 1-0-1 x30d','FBS, HBA1C','150, 550',1100,'cash'),
 (103,'2026-11-02',1,'Rohan Deshpande','9890011223', 8,'Aundh, Pune',    'Dr. Iyer', 'Paediatrics',     1,500,'A09',  'Infectious gastroenteritis and colitis','Econorm 250 1-0-1 x5d, Ondem MD 4 1-0-0 x3d','CBC','300',800,'upi'),
 (104,'2026-11-03',1,'Suresh Patil',   '9850098500',61,'Hadapsar, Pune', 'Dr. Rao',  'Orthopaedics',    1,600,'M17.9','Osteoarthritis of knee, unspecified','Zerodol SP 1-0-1 x7d, Pan 40 1-0-0 x7d','XR-KNEE','450',1050,'card'),
 (105,'2026-11-03',2,'Asha Kulkarni',  '9822012345',34,'Kothrud, Pune',  'Dr. Mehta','General Medicine',0,400,'J06.9','Acute upper respiratory infection','Azithral 500 1-0-0 x3d','CBC','300',700,'upi'),
 (106,'2026-11-04',1,'Kavya Nair',     '9545123456', 5,'Wakad, Pune',    'Dr. Iyer', 'Paediatrics',     1,500,'J06.9','Acute upper respiratory infection','Calpol 250 1-1-1 x3d',null,null,500,'cash'),
 (107,'2026-11-04',1,'Meera Joshi',    '9922334455',27,'Baner, Pune',    'Dr. Khan', 'General Medicine',0,400,'D50.9','Iron deficiency anaemia, unspecified','Livogen 1-0-0 x30d','CBC, FERRITIN','350, 700',1000,'upi'),
 (108,'2026-11-05',3,'Imran Shaikh',   '9765432100',52,'Camp, Pune',     'Dr. Mehta','General Medicine',0,400,'E11.9','Type 2 diabetes mellitus without complications','Glycomet 500 1-0-1 x30d, Atorva 10 0-0-1 x30d','HBA1C','550',950,'upi'),
 (109,'2026-11-05',1,'Suresh Patil',   '9850098500',61,'Hadapsar, Pune', 'Dr. Rao',  'Orthopaedics',    1,600,'M17.9','Osteoarthritis of knee, unspecified','Zerodol SP 1-0-1 x5d',null,null,600,'cash'),
 (110,'2026-11-06',2,'Meera Joshi',    '9922334455',27,'Baner, Pune',    'Dr. Khan', 'General Medicine',0,400,'D50.9','Iron deficiency anaemia, unspecified','Livogen 1-0-0 x30d','CBC','350',750,'upi');

\echo
\echo '== 0. The register (UNF): one wide row per visit =='
select visit_no, visit_date, token, patient_name, doctor_name, doctor_dept, medicines, lab_tests, lab_prices, amount_paid
from demo.register_unnormalized order by visit_no;

-- =====================================================================================
-- 1. Functional dependencies, tested against the data.
--    An FD X -> Y holds when no value of X appears with two different values of Y,
--    so each check counts the X values that break it (0 = the FD holds in this data).
-- =====================================================================================
\echo '== 1. FD checks on the register (violations = 0 means the FD holds) =='
select 'visit_no -> every other column' as fd,
       (select count(*) from (select visit_no from demo.register_unnormalized group by visit_no having count(*) > 1) x) as violations
union all
select 'patient_phone -> patient_name, patient_address',
       (select count(*) from (select patient_phone from demo.register_unnormalized group by patient_phone
                              having count(distinct (patient_name, patient_address)) > 1) x)
union all
select 'doctor_name -> doctor_dept, doctor_fee',
       (select count(*) from (select doctor_name from demo.register_unnormalized group by doctor_name
                              having count(distinct (doctor_dept, doctor_fee)) > 1) x)
union all
select 'doctor_dept -> dept_floor',
       (select count(*) from (select doctor_dept from demo.register_unnormalized group by doctor_dept
                              having count(distinct dept_floor) > 1) x)
union all
select 'diagnosis_code -> diagnosis',
       (select count(*) from (select diagnosis_code from demo.register_unnormalized group by diagnosis_code
                              having count(distinct diagnosis) > 1) x)
union all
select '(doctor_name, visit_date, token) -> visit_no',
       (select count(*) from (select doctor_name, visit_date, token from demo.register_unnormalized
                              group by doctor_name, visit_date, token having count(distinct visit_no) > 1) x);

\echo '== 2. Anomalies: how many register rows repeat the same fact =='
select 'update: Dr. Mehta''s fee is written in' as anomaly, count(*) as rows_touched
from demo.register_unnormalized where doctor_name = 'Dr. Mehta'
union all
select 'update: the General Medicine floor is written in', count(*)
from demo.register_unnormalized where doctor_dept = 'General Medicine'
union all
select 'delete: Orthopaedics + its floor + Dr. Rao exist only in', count(*)
from demo.register_unnormalized where doctor_dept = 'Orthopaedics';

-- =====================================================================================
-- 3. 1NF: every value atomic.
--    a) medicines: flatten the list -> one row per (visit, medicine line); visit columns repeat.
--    b) lab tests: a SECOND, independent repeating group. Flattening it into the same table would
--       produce (medicines x labs) rows per visit (a multivalued dependency, the 4NF problem),
--       so it moves to its own table with the visit key.
-- =====================================================================================
create table demo.register_1nf (
  visit_no        integer       not null,
  line_no         smallint      not null,
  visit_date      date          not null,
  token           smallint      not null,
  patient_name    text          not null,
  patient_phone   text          not null,
  patient_age     smallint      not null,
  patient_address text          not null,
  doctor_name     text          not null,
  doctor_dept     text          not null,
  dept_floor      smallint      not null,
  doctor_fee      numeric(12,2) not null,
  diagnosis_code  text          not null,
  diagnosis       text          not null,
  medicine        text          not null,
  frequency       text          not null check (frequency ~ '^[0-9½]-[0-9½]-[0-9½]$'),
  days            smallint      not null check (days between 1 and 365),
  amount_paid     numeric(12,2) not null,
  payment_mode    text          not null,
  primary key (visit_no, line_no)
);

insert into demo.register_1nf
select r.visit_no, m.line_no, r.visit_date, r.token, r.patient_name, r.patient_phone, r.patient_age,
       r.patient_address, r.doctor_name, r.doctor_dept, r.dept_floor, r.doctor_fee, r.diagnosis_code,
       r.diagnosis, p.g[1], p.g[2], p.g[3]::smallint, r.amount_paid, r.payment_mode
from demo.register_unnormalized r
cross join lateral unnest(string_to_array(r.medicines, ', ')) with ordinality as m(item, line_no)
cross join lateral (select regexp_match(m.item, '^(.+) ([0-9½]-[0-9½]-[0-9½]) x([0-9]+)d$') as g) p;

create table demo.visit_labs (
  visit_no      integer       not null,
  lab_code      text          not null,
  price_charged numeric(12,2) not null check (price_charged >= 0),
  primary key (visit_no, lab_code)
);

insert into demo.visit_labs
select r.visit_no, l.code, l.price::numeric(12,2)
from demo.register_unnormalized r
cross join lateral unnest(string_to_array(r.lab_tests, ', '), string_to_array(r.lab_prices, ', ')) as l(code, price);

\echo '== 3. 1NF: register_1nf (one row per medicine line) and visit_labs =='
select visit_no, line_no, patient_name, doctor_name, doctor_fee, medicine, frequency, days
from demo.register_1nf order by visit_no, line_no;
select visit_no, lab_code, price_charged from demo.visit_labs order by visit_no, lab_code;

\echo '-- lab_code -> price does NOT hold: CBC was charged 300 and later 350, so price belongs to (visit, test)'
select lab_code, string_agg(distinct price_charged::text, ', ') as prices_seen
from demo.visit_labs group by lab_code having count(distinct price_charged) > 1;

-- =====================================================================================
-- 4. 2NF: no non-key column may depend on PART of a composite key.
--    register_1nf has key (visit_no, line_no), but everything except medicine/frequency/days
--    depends on visit_no alone (a partial dependency) -> split out visits_2nf.
--    visit_labs (visit_no, lab_code) -> price_charged is a FULL dependency (see the CBC check), so it stays.
-- =====================================================================================
create table demo.visits_2nf (
  visit_no        integer       primary key,
  visit_date      date          not null,
  token           smallint      not null,
  patient_name    text          not null,
  patient_phone   text          not null,
  patient_age     smallint      not null,
  patient_address text          not null,
  doctor_name     text          not null,
  doctor_dept     text          not null,
  dept_floor      smallint      not null,
  doctor_fee      numeric(12,2) not null,
  diagnosis_code  text          not null,
  diagnosis       text          not null,
  amount_paid     numeric(12,2) not null,
  payment_mode    text          not null
);

-- `distinct` collapses the repeated visit columns; the primary key would reject a visit_no
-- with two different values, which proves visit_no -> (these columns) holds.
insert into demo.visits_2nf
select distinct visit_no, visit_date, token, patient_name, patient_phone, patient_age, patient_address,
       doctor_name, doctor_dept, dept_floor, doctor_fee, diagnosis_code, diagnosis, amount_paid, payment_mode
from demo.register_1nf;

create table demo.visit_medicines (
  visit_no  integer  not null,
  line_no   smallint not null,
  medicine  text     not null,
  frequency text     not null,
  days      smallint not null,
  primary key (visit_no, line_no)
);

insert into demo.visit_medicines
select visit_no, line_no, medicine, frequency, days from demo.register_1nf;

-- =====================================================================================
-- 5. 3NF: no transitive dependency key -> non-key -> non-key.
--    visit_no -> patient_phone  -> patient_name, patient_address   => patients
--    visit_no -> doctor_name    -> doctor_dept, doctor_fee         => doctors
--    doctor_name -> doctor_dept -> dept_floor                      => departments
--    visit_no -> diagnosis_code -> diagnosis                       => icd_codes
--    Each insert uses `distinct` on the determinant; a primary-key violation here would mean the FD is false.
-- =====================================================================================
create table demo.departments (
  name  text     primary key,
  floor smallint not null
);
insert into demo.departments select distinct doctor_dept, dept_floor from demo.visits_2nf;

create table demo.doctors (
  name       text          primary key,
  department text          not null references demo.departments (name),
  fee        numeric(12,2) not null check (fee >= 0)
);
insert into demo.doctors select distinct doctor_name, doctor_dept, doctor_fee from demo.visits_2nf;

create table demo.patients (
  phone   text primary key,
  name    text not null,
  address text not null
);
insert into demo.patients select distinct patient_phone, patient_name, patient_address from demo.visits_2nf;

create table demo.icd_codes (
  code  text primary key,
  title text not null
);
insert into demo.icd_codes select distinct diagnosis_code, diagnosis from demo.visits_2nf;

create table demo.visits (
  visit_no       integer       primary key,
  visit_date     date          not null,
  token          smallint      not null check (token > 0),
  patient_phone  text          not null references demo.patients (phone),
  patient_age    smallint      not null,
  doctor_name    text          not null references demo.doctors (name),
  diagnosis_code text          not null references demo.icd_codes (code),
  amount_paid    numeric(12,2) not null,
  payment_mode   text          not null,
  unique (doctor_name, visit_date, token)   -- the second candidate key
);
insert into demo.visits
select visit_no, visit_date, token, patient_phone, patient_age, doctor_name, diagnosis_code, amount_paid, payment_mode
from demo.visits_2nf;

-- Catalogs for the child tables. lab_tests.current_price is the latest price; old visits keep
-- the price they were charged (visit_labs.price_charged), which is a historical fact, not a copy.
create table demo.medicines (
  name text primary key
);
insert into demo.medicines select distinct medicine from demo.visit_medicines;

create table demo.lab_tests (
  code          text          primary key,
  current_price numeric(12,2) not null
);
insert into demo.lab_tests
select distinct on (vl.lab_code) vl.lab_code, vl.price_charged
from demo.visit_labs vl
join demo.visits v on v.visit_no = vl.visit_no
order by vl.lab_code, v.visit_date desc, v.visit_no desc;

alter table demo.visit_medicines
  add foreign key (visit_no) references demo.visits (visit_no),
  add foreign key (medicine) references demo.medicines (name);
alter table demo.visit_labs
  add foreign key (visit_no) references demo.visits (visit_no),
  add foreign key (lab_code) references demo.lab_tests (code);

\echo '== 5. 3NF/BCNF tables (row counts) =='
select 'departments' as table_name, count(*) as row_count from demo.departments
union all select 'doctors',         count(*) from demo.doctors
union all select 'patients',        count(*) from demo.patients
union all select 'icd_codes',       count(*) from demo.icd_codes
union all select 'visits',          count(*) from demo.visits
union all select 'visit_medicines', count(*) from demo.visit_medicines
union all select 'medicines',       count(*) from demo.medicines
union all select 'visit_labs',      count(*) from demo.visit_labs
union all select 'lab_tests',       count(*) from demo.lab_tests;

\echo '-- the anomalies are gone: Dr. Mehta''s fee and the General Medicine floor are now stored once'
select d.name, d.fee, dp.name as department, dp.floor
from demo.doctors d join demo.departments dp on dp.name = d.department
order by d.name;

-- =====================================================================================
-- 6. A LOSSY decomposition, for contrast.
--    Split the visit into (visit_no, doctor_name) and (doctor_name, patient_phone).
--    The common column doctor_name is not a key of either part, so joining them back
--    invents visits that never happened (spurious tuples).
-- =====================================================================================
\echo '== 6. Lossy split on doctor_name: joined rows vs real visits =='
with r1 as (select distinct visit_no, doctor_name from demo.register_unnormalized),
     r2 as (select distinct doctor_name, patient_phone from demo.register_unnormalized)
select (select count(*) from demo.register_unnormalized)                   as real_visits,
       (select count(*) from r1 join r2 using (doctor_name))               as rows_after_join,
       (select count(*) from r1 join r2 using (doctor_name)) - (select count(*) from demo.register_unnormalized) as spurious_rows;

-- =====================================================================================
-- 7. LOSSLESS join: rebuild the original register from the 3NF tables.
--    Every split above shared a column that is a key of one side (visit_no, patient_phone,
--    doctor_name, doctor_dept, diagnosis_code), which is the lossless-join condition.
--    Medicines and labs are aggregated in their own lateral subqueries first, so joining two
--    one-to-many tables cannot multiply rows.
-- =====================================================================================
create view demo.register_rebuilt as
select v.visit_no, v.visit_date, v.token,
       p.name  as patient_name, p.phone as patient_phone, v.patient_age, p.address as patient_address,
       d.name  as doctor_name,  d.department as doctor_dept, dp.floor as dept_floor, d.fee as doctor_fee,
       v.diagnosis_code, i.title as diagnosis,
       m.medicines, l.lab_tests, l.lab_prices,
       v.amount_paid, v.payment_mode
from demo.visits v
join demo.patients    p  on p.phone = v.patient_phone
join demo.doctors     d  on d.name  = v.doctor_name
join demo.departments dp on dp.name = d.department
join demo.icd_codes   i  on i.code  = v.diagnosis_code
cross join lateral (
  select string_agg(vm.medicine || ' ' || vm.frequency || ' x' || vm.days || 'd', ', ' order by vm.line_no) as medicines
  from demo.visit_medicines vm where vm.visit_no = v.visit_no
) m
cross join lateral (
  select string_agg(vl.lab_code, ', ' order by vl.lab_code)                         as lab_tests,
         string_agg(trim_scale(vl.price_charged)::text, ', ' order by vl.lab_code) as lab_prices
  from demo.visit_labs vl where vl.visit_no = v.visit_no
) l;

\echo '== 7. Lossless-join proof: EXCEPT ALL both ways must be 0 =='
select (select count(*) from demo.register_unnormalized) as original_rows,
       (select count(*) from demo.register_rebuilt)      as rebuilt_rows,
       (select count(*) from (select * from demo.register_unnormalized
                              except all
                              select * from demo.register_rebuilt) x) as only_in_original,
       (select count(*) from (select * from demo.register_rebuilt
                              except all
                              select * from demo.register_unnormalized) x) as only_in_rebuilt;

select visit_no, patient_name, doctor_name, medicines, lab_tests, lab_prices
from demo.register_rebuilt order by visit_no;

commit;
