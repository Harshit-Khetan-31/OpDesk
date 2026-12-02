// npm run db:seed [-- --test]
// Fills an empty, migrated database with three demo clinics and a year of realistic OPD activity.
//   - Global catalogs from db/seeds/*.csv (ICD-10 codes, medicines).
//   - Per clinic, as opdesk_owner inside that clinic's RLS context: staff, departments, doctors with weekly
//     schedules and leave, lab catalog, wards and beds, patients (Faker en_IN, fixed seed: same data every run).
//   - db/seeds/history.sql generates the past year set-based (fast); user triggers on the bulk tables are
//     switched off for that step only.
//   - The coming week is booked through book_appointment(), so the real function and triggers run.
//   - Finally the materialized view is refreshed and summary numbers are printed.
// Demo logins: db/seeds/README.md (fake accounts, password Demo@1234).
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { Faker, base, en, en_IN } from '@faker-js/faker';
import type pg from 'pg';
import { env } from '../config/env.js';
import { connectTarget, runCli } from './db-target.js';

const SEEDS_DIR = fileURLToPath(new URL('../../db/seeds/', import.meta.url));
const DEMO_PASSWORD = 'Demo@1234';

// ---------------------------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------------------------
interface ClinicConfig {
  name: string; slug: string; short: string; city: string; state: string; phone: string;
  pincodeBase: number; patients: number; regPrefix: string;
  departments: Record<string, number>; // department -> number of doctors
}

const CLINICS: ClinicConfig[] = [
  { name: 'Sanjeevani Clinic', slug: 'sanjeevani-pune', short: 'sanjeevani', city: 'Pune', state: 'Maharashtra',
    phone: '9822000101', pincodeBase: 411001, patients: 2600, regPrefix: 'MMC',
    departments: { 'General Medicine': 3, Paediatrics: 2, Orthopaedics: 1, Gynaecology: 1, Dermatology: 1, ENT: 1, Cardiology: 1 } },
  { name: 'Narmada Nursing Home', slug: 'narmada-indore', short: 'narmada', city: 'Indore', state: 'Madhya Pradesh',
    phone: '9826000202', pincodeBase: 452001, patients: 2000, regPrefix: 'MPMC',
    departments: { 'General Medicine': 3, Paediatrics: 1, Orthopaedics: 1, Gynaecology: 2, Ophthalmology: 1 } },
  { name: 'Periyar Family Clinic', slug: 'periyar-kochi', short: 'periyar', city: 'Kochi', state: 'Kerala',
    phone: '9847000303', pincodeBase: 682001, patients: 1400, regPrefix: 'TCMC',
    departments: { 'General Medicine': 2, Paediatrics: 1, Dermatology: 1, ENT: 1, Ophthalmology: 1, Orthopaedics: 1 } },
];

interface DeptProfile {
  pool: 'all' | 'child' | 'adult' | 'woman';
  icdCommon: string[]; icdSeasonal: string[]; meds: string[]; complaints: string[];
  consult: [number, number]; demand: number; fee: [number, number]; qualification: string; slotMinutes: number;
}

const PROFILES: Record<string, DeptProfile> = {
  'General Medicine': {
    pool: 'all', consult: [6, 12], demand: 1.15, fee: [300, 500], qualification: 'MBBS, MD (General Medicine)', slotMinutes: 10,
    icdCommon: ['J06.9', 'J00', 'J02.9', 'R50.9', 'A09.9', 'K29.7', 'K30', 'I10', 'E11.9', 'E78.5', 'R51', 'M79.1', 'J20.9',
      'N39.0', 'D50.9', 'E55.9', 'K21.9', 'J30.4', 'R53', 'Z00.0', 'Z76.0', 'E03.9', 'R42', 'J45.9', 'B34.9'],
    icdSeasonal: ['A90', 'A92.0', 'B54', 'A01.0', 'J11.1', 'B34.9', 'R50.9', 'A09.0', 'A27.9'],
    meds: ['Dolo 650', 'Crocin', 'Combiflam', 'Azithral', 'Augmentin 625 Duo', 'Taxim-O', 'Cetzine', 'Levocet', 'Montair-LC',
      'Ascoril LS', 'Sinarest', 'Pan', 'Pan-D', 'Rablet', 'Ondem', 'Electral', 'Econorm', 'Glycomet', 'Glycomet-GP 1', 'Telma',
      'Amlong', 'Atorva', 'Thyronorm', 'Shelcal', 'Uprise-D3', 'Becosules', 'Livogen', 'Ciplox', 'O2', 'Norflox-TZ'],
    complaints: ['Fever for 3 days', 'Cough and cold', 'Sore throat', 'Body ache and fatigue', 'Loose motions since yesterday',
      'Acidity and burning in chest', 'Headache', 'Follow-up for BP', 'Follow-up for sugar', 'Burning urination', 'Giddiness',
      'Routine check-up', 'Repeat prescription'],
  },
  Paediatrics: {
    pool: 'child', consult: [7, 14], demand: 1.1, fee: [400, 600], qualification: 'MBBS, MD (Paediatrics)', slotMinutes: 15,
    icdCommon: ['J06.9', 'J00', 'R50.9', 'J20.9', 'J21.9', 'A09.9', 'H66.9', 'B82.9', 'L20.9', 'Z00.1', 'J45.9', 'R11', 'B01.9',
      'E44.0', 'D50.9', 'J03.9'],
    icdSeasonal: ['R50.9', 'A90', 'J11.1', 'A09.0', 'B34.9'],
    meds: ['Calpol', 'Crocin Pediatric Drops', 'Ibugesic', 'Azithral', 'Augmentin Duo', 'Cetzine', 'Ondem', 'Electral',
      'Zinconia', 'Econorm', 'Bandy', 'Ascoril LS', 'Levolin', 'Asthalin'],
    complaints: ['Fever since last night', 'Cough and runny nose', 'Vomiting', 'Loose stools', 'Ear pain', 'Not eating well',
      'Rash on body', 'Vaccination due', 'Wheezing'],
  },
  Orthopaedics: {
    pool: 'adult', consult: [8, 15], demand: 0.9, fee: [500, 700], qualification: 'MBBS, MS (Orthopaedics)', slotMinutes: 15,
    icdCommon: ['M17.9', 'M54.5', 'M54.2', 'M54.4', 'M79.1', 'M25.5', 'M75.0', 'M77.1', 'M72.2', 'S93.4', 'S63.5', 'M81.9',
      'M47.8', 'M51.2', 'M10.9', 'S52.5', 'M62.6', 'M65.4', 'M16.9'],
    icdSeasonal: [],
    meds: ['Zerodol-SP', 'Zerodol-P', 'Hifenac', 'Ultracet', 'Nucoxia', 'Myoril', 'Voveran Emulgel', 'Shelcal', 'Uprise-D3',
      'Pan', 'Pregalin', 'Methycobal', 'Febutaz'],
    complaints: ['Knee pain', 'Lower back pain', 'Neck pain', 'Shoulder stiffness', 'Ankle sprain', 'Heel pain',
      'Wrist pain after a fall', 'Joint pain in the morning'],
  },
  Gynaecology: {
    pool: 'woman', consult: [10, 18], demand: 0.95, fee: [500, 800], qualification: 'MBBS, MS (Obstetrics & Gynaecology)', slotMinutes: 15,
    icdCommon: ['N94.6', 'N92.0', 'E28.2', 'Z34.9', 'N76.0', 'B37.3', 'N39.0', 'O21.0', 'D50.9', 'N91.2', 'N83.2', 'N95.1',
      'Z30.0', 'N97.9', 'N73.9', 'O24.4'],
    icdSeasonal: [],
    meds: ['Meftal-Spas', 'Pause-MF', 'Susten', 'Duphaston', 'Folvite', 'Orofer XT', 'Shelcal', 'Candid V6', 'Forcan',
      'Regestrone', 'Doxinate', 'Letroz', 'Ovral L', 'Flagyl'],
    complaints: ['Painful periods', 'Irregular periods', 'Heavy bleeding', 'Pregnancy check-up', 'White discharge',
      'Nausea in early pregnancy', 'Trying to conceive'],
  },
  Dermatology: {
    pool: 'all', consult: [6, 12], demand: 1.0, fee: [400, 600], qualification: 'MBBS, MD (Dermatology)', slotMinutes: 10,
    icdCommon: ['L70.0', 'B35.4', 'B35.6', 'L20.9', 'L50.9', 'L30.9', 'B86', 'L21.9', 'L63.9', 'L65.9', 'L80', 'L81.1',
      'L40.0', 'B36.0', 'L23.9', 'L29.9', 'B07', 'L02.9'],
    icdSeasonal: ['B35.4', 'B35.6', 'B36.0', 'L02.9'],
    meds: ['Candid-B', 'Lulifin', 'Sebifin', 'Itaspor', 'Levocet', 'Atarax', 'Allegra', 'Benzac AC', 'Adaferin', 'Clindac A',
      'Momate', 'Tenovate', 'Permite', 'Lacto Calamine', 'Nizral', 'Mintop', 'T-Bact', 'Fucidin', 'Isotroin'],
    complaints: ['Itchy rash', 'Pimples on face', 'Hair fall', 'Ring-like patches on skin', 'Dandruff', 'White patches',
      'Dark patches on face', 'Boil on leg'],
  },
  ENT: {
    pool: 'all', consult: [7, 14], demand: 0.9, fee: [400, 600], qualification: 'MBBS, MS (ENT)', slotMinutes: 15,
    icdCommon: ['J32.9', 'J01.9', 'J03.9', 'J30.4', 'H66.9', 'H60.9', 'H61.2', 'H81.1', 'J34.2', 'J35.0', 'H93.1', 'J04.0',
      'J02.9', 'H91.9'],
    icdSeasonal: ['J01.9', 'J02.9'],
    meds: ['Augmentin 625 Duo', 'Azithral', 'Montair-LC', 'Allegra', 'Otrivin', 'Nasivion', 'Flomist', 'Nasoclear', 'Waxsol',
      'Candid Ear Drops', 'Ciplox-D', 'Vertin', 'Stugeron', 'Dolo 650'],
    complaints: ['Ear pain', 'Blocked nose', 'Sore throat', 'Ringing in ears', 'Giddiness', 'Reduced hearing', 'Recurrent sneezing'],
  },
  Cardiology: {
    pool: 'adult', consult: [10, 20], demand: 0.8, fee: [700, 1000], qualification: 'MBBS, MD, DM (Cardiology)', slotMinutes: 20,
    icdCommon: ['I10', 'I11.9', 'I20.9', 'I25.1', 'E78.5', 'R07.4', 'I48.9', 'I50.9', 'R06.0', 'E78.0'],
    icdSeasonal: [],
    meds: ['Telma', 'Telma-H', 'Telma-AM', 'Amlong', 'Met XL', 'Atorva', 'Rosuvas', 'Ecosprin', 'Ecosprin-AV', 'Clopilet',
      'Sorbitrate', 'Lasix', 'Aldactone', 'Cardace'],
    complaints: ['Chest pain on exertion', 'Palpitations', 'Breathlessness', 'BP follow-up', 'High cholesterol report', 'ECG review'],
  },
  Ophthalmology: {
    pool: 'all', consult: [8, 15], demand: 0.85, fee: [400, 600], qualification: 'MBBS, MS (Ophthalmology)', slotMinutes: 15,
    icdCommon: ['H10.9', 'H10.1', 'H52.1', 'H52.4', 'H25.9', 'H00.0', 'H04.1', 'H40.9', 'H11.0', 'Z01.0'],
    icdSeasonal: ['H10.9', 'H10.1'],
    meds: ['Vigamox', 'Ciplox Eye Drops', 'Toba', 'Refresh Tears', 'Olopat', 'Glucomol', 'Xalatan', 'Pred Forte'],
    complaints: ['Red eyes', 'Watering from eyes', 'Blurred vision', 'Difficulty reading', 'Stye on eyelid', 'Dry eyes', 'Eye check-up'],
  },
};

// Clinic closed days (national holidays) inside the seeded year; the day after is busier.
const HOLIDAYS = ['2025-12-25', '2026-01-26', '2026-03-04', '2026-08-15', '2026-10-02', '2026-11-09'];

const LAB_TESTS: Array<[code: string, name: string, price: number, sample: string, tat: number, unit: string | null]> = [
  ['CBC', 'Complete blood count', 350, 'Blood (EDTA)', 6, null],
  ['FBS', 'Fasting blood sugar', 120, 'Blood (fluoride)', 4, 'mg/dL'],
  ['URINE-RE', 'Urine routine examination', 150, 'Urine', 4, null],
  ['HBA1C', 'Glycated haemoglobin', 550, 'Blood (EDTA)', 12, '%'],
  ['LIPID', 'Lipid profile', 650, 'Blood (serum)', 12, 'mg/dL'],
  ['TSH', 'Thyroid stimulating hormone', 400, 'Blood (serum)', 24, 'µIU/mL'],
  ['CRP', 'C-reactive protein', 450, 'Blood (serum)', 6, 'mg/L'],
  ['LFT', 'Liver function test', 700, 'Blood (serum)', 12, null],
  ['KFT', 'Kidney function test', 650, 'Blood (serum)', 12, null],
  ['PPBS', 'Post-prandial blood sugar', 120, 'Blood (fluoride)', 4, 'mg/dL'],
  ['DENGUE-NS1', 'Dengue NS1 antigen', 650, 'Blood (serum)', 6, null],
  ['WIDAL', 'Widal test', 250, 'Blood (serum)', 6, null],
  ['MP', 'Malaria parasite smear', 200, 'Blood (EDTA)', 4, null],
  ['XR-CHEST', 'X-ray chest PA view', 450, 'Imaging', 2, null],
  ['ECG', 'Electrocardiogram', 300, 'Procedure', 1, null],
  ['VITD', 'Vitamin D (25-OH)', 1500, 'Blood (serum)', 24, 'ng/mL'],
  ['B12', 'Vitamin B12', 900, 'Blood (serum)', 24, 'pg/mL'],
  ['USG-ABD', 'Ultrasound abdomen', 1200, 'Imaging', 2, null],
];

const ALLERGENS = ['Penicillin', 'Sulfa drugs', 'Aspirin', 'Ibuprofen', 'Peanuts', 'Dust mites', 'Pollen', 'Shellfish', 'Latex', 'Eggs'];
const BULK_TABLES = ['patients', 'appointments', 'consultations', 'prescriptions', 'prescription_items', 'lab_orders',
  'lab_order_items', 'admissions', 'invoices', 'invoice_items', 'payments'];

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------
/** Minimal CSV reader for our two files: comma separated, fields with commas are double-quoted. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cells: string[] = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
        else if (ch === '"') quoted = false;
        else cur += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { cells.push(cur); cur = ''; }
      else cur += ch;
    }
    cells.push(cur);
    rows.push(cells);
  }
  return rows.slice(1); // drop the header
}

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

async function insertCatalogs(c: pg.Client): Promise<void> {
  const icd = parseCsv(await readFile(`${SEEDS_DIR}icd_codes.csv`, 'utf8'));
  await c.query(
    'insert into icd_codes (code, title, chapter) select * from unnest($1::text[], $2::text[], $3::text[])',
    [icd.map((r) => r[0]), icd.map((r) => r[1]), icd.map((r) => r[2])],
  );
  const meds = parseCsv(await readFile(`${SEEDS_DIR}medicines.csv`, 'utf8'));
  await c.query(
    `insert into medicines (generic_name, brand_name, form, strength)
     select g, b, f::medicine_form, s from unnest($1::text[], $2::text[], $3::text[], $4::text[]) as t(g, b, f, s)`,
    [meds.map((r) => r[0]), meds.map((r) => r[1]), meds.map((r) => r[2]), meds.map((r) => r[3])],
  );
  console.log(`  catalogs: ${icd.length} ICD-10 codes, ${meds.length} medicines`);
}

async function seedClinic(c: pg.Client, cfg: ClinicConfig, index: number, hash: string, medIdsByBrand: Map<string, string[]>) {
  const faker = new Faker({ locale: [en_IN, en, base] });
  faker.seed(20261213 + index);
  const t0 = Date.now();

  const signup = await c.query<{ clinic_id: string; user_id: string }>(
    `select clinic_id::text, user_id::text from signup_clinic($1, $2, $3, $4, $5, $6, $7, $8)`,
    [cfg.name, cfg.slug, cfg.city, cfg.state, cfg.phone, `${faker.person.firstName()} ${faker.person.lastName()}`,
      `owner@${cfg.short}.demo`, hash],
  );
  const clinicId = signup.rows[0]!.clinic_id;
  const ownerId = signup.rows[0]!.user_id;

  await c.query('begin');
  try {
    await c.query("select set_config('app.clinic_id', $1, true), set_config('app.user_id', $2, true)", [clinicId, ownerId]);
    const one = async <T extends pg.QueryResultRow>(sql: string, params: unknown[]) => (await c.query<T>(sql, params)).rows[0]!;

    // Staff
    const staff: Array<[string, string]> = [['admin', 'admin'], ['reception1', 'receptionist'], ['reception2', 'receptionist']];
    for (const [local, role] of staff) {
      await c.query(
        `insert into users (clinic_id, email, password_hash, full_name, role, phone) values ($1, $2, $3, $4, $5::user_role, $6)`,
        [clinicId, `${local}@${cfg.short}.demo`, hash, `${faker.person.firstName()} ${faker.person.lastName()}`, role,
          `9${faker.string.numeric(9)}`],
      );
    }

    // Departments and doctors (doctor1@…, doctor2@… in the order listed in CLINICS)
    let doctorNo = 0;
    const doctorIds: string[] = [];
    for (const [dept, count] of Object.entries(cfg.departments)) {
      const profile = PROFILES[dept]!;
      const d = await one<{ id: string }>('insert into departments (clinic_id, name) values ($1, $2) returning id', [clinicId, dept]);
      for (let k = 0; k < count; k++) {
        doctorNo++;
        const sex = faker.helpers.arrayElement(['female', 'male'] as const);
        const u = await one<{ id: string }>(
          `insert into users (clinic_id, email, password_hash, full_name, role, phone) values ($1, $2, $3, $4, 'doctor', $5) returning id`,
          [clinicId, `doctor${doctorNo}@${cfg.short}.demo`, hash,
            `Dr. ${faker.person.firstName(sex)} ${faker.person.lastName()}`, `9${faker.string.numeric(9)}`],
        );
        const fee = Math.round(faker.number.int({ min: profile.fee[0], max: profile.fee[1] }) / 50) * 50;
        await c.query(
          `insert into doctors (user_id, clinic_id, department_id, medical_reg_no, qualification, consultation_fee, slot_minutes,
                                room_label, experience_years)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [u.id, clinicId, d.id, `${cfg.regPrefix}-${faker.number.int({ min: 1998, max: 2019 })}-${faker.string.numeric(5)}`,
            profile.qualification, fee, profile.slotMinutes, `Room ${doctorNo}`, faker.number.int({ min: 4, max: 30 })],
        );
        doctorIds.push(u.id);
        // Mon–Sat mornings for everyone; ~70 % also see patients in the evening.
        const evening = faker.number.float() < 0.7;
        for (let wd = 1; wd <= 6; wd++) {
          await c.query(`insert into doctor_schedules (clinic_id, doctor_id, weekday, start_time, end_time) values ($1, $2, $3, '10:00', '13:00')`,
            [clinicId, u.id, wd]);
          if (evening && wd !== 6) {
            await c.query(`insert into doctor_schedules (clinic_id, doctor_id, weekday, start_time, end_time) values ($1, $2, $3, '17:00', '20:00')`,
              [clinicId, u.id, wd]);
          }
        }
        // A few days of leave in the past year (never today or the coming week, so the demo queue is full).
        const leaveDays = new Set<string>();
        for (let i = 0; i < 6; i++) leaveDays.add(isoDate(faker.date.between({ from: new Date(Date.now() - 360 * 864e5), to: new Date(Date.now() - 864e5) })));
        for (const day of leaveDays) {
          await c.query(`insert into doctor_leaves (clinic_id, doctor_id, leave_date, reason) values ($1, $2, $3, $4)`,
            [clinicId, u.id, day, faker.helpers.arrayElement(['Conference', 'Personal', 'Family function', 'Unwell'])]);
        }
      }
    }

    // Lab catalog, wards and beds
    for (const [code, name, price, sample, tat, unit] of LAB_TESTS) {
      await c.query(
        `insert into lab_tests (clinic_id, code, name, price, sample_type, turnaround_hours, unit) values ($1, $2, $3, $4, $5, $6, $7)`,
        [clinicId, code, name, price, sample, tat, unit]);
    }
    for (const [wardName, type, rate, prefix, beds] of [['General Ward', 'general', 1200, 'G', 8], ['Private Rooms', 'private', 3500, 'P', 4]] as const) {
      const w = await one<{ id: string }>(
        `insert into wards (clinic_id, name, ward_type, daily_rate) values ($1, $2, $3, $4) returning id`, [clinicId, wardName, type, rate]);
      for (let b = 1; b <= beds; b++) {
        await c.query(`insert into beds (clinic_id, ward_id, bed_code) values ($1, $2, $3)`, [clinicId, w.id, `${prefix}-${String(b).padStart(2, '0')}`]);
      }
    }

    // Patients (Faker en_IN). Ages: ~20 % children, ~65 % adults, ~15 % over 65.
    const P = { name: [] as string[], gender: [] as string[], dob: [] as string[], phone: [] as string[], email: [] as (string | null)[],
      addr: [] as string[], pin: [] as string[], blood: [] as (string | null)[], ecName: [] as (string | null)[], ecPhone: [] as (string | null)[] };
    const usedPhones = new Set<string>();
    for (let i = 0; i < cfg.patients; i++) {
      const g = faker.helpers.weightedArrayElement([{ weight: 50, value: 'female' }, { weight: 49, value: 'male' }, { weight: 1, value: 'other' }]);
      const first = faker.person.firstName(g === 'other' ? undefined : g);
      const last = faker.person.lastName();
      const age = faker.helpers.weightedArrayElement([
        { weight: 20, value: faker.number.int({ min: 0, max: 13 }) },
        { weight: 65, value: faker.number.int({ min: 14, max: 64 }) },
        { weight: 15, value: faker.number.int({ min: 65, max: 88 }) },
      ]);
      const dob = new Date(Date.now() - (age * 365.25 + faker.number.int({ min: 1, max: 360 })) * 864e5);
      let phone: string;
      do { phone = `${faker.helpers.arrayElement(['6', '7', '8', '9'])}${faker.string.numeric(9)}`; } while (usedPhones.has(phone));
      usedPhones.add(phone);
      P.name.push(`${first} ${last}`);
      P.gender.push(g);
      P.dob.push(isoDate(dob));
      P.phone.push(phone);
      P.email.push(age >= 18 && faker.number.float() < 0.3 ? `${first}.${last}${faker.number.int({ min: 1, max: 99 })}@example.com`.toLowerCase().replace(/[^a-z0-9.@]/g, '') : null);
      P.addr.push(faker.location.streetAddress());
      P.pin.push(String(cfg.pincodeBase + faker.number.int({ min: 0, max: 60 })));
      P.blood.push(faker.number.float() < 0.7 ? faker.helpers.arrayElement(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']) : null);
      const ec = age < 18 || faker.number.float() < 0.5;
      P.ecName.push(ec ? `${faker.person.firstName()} ${last}` : null);
      P.ecPhone.push(ec ? `9${faker.string.numeric(9)}` : null);
    }
    await c.query(
      `insert into patients (clinic_id, full_name, gender, date_of_birth, phone, email, address_line, city, pincode, blood_group,
                             emergency_contact_name, emergency_contact_phone)
       select $1, n, g::gender, d::date, ph, e, a, $2, pc, b::blood_group, en, ep
         from unnest($3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[], $10::text[], $11::text[], $12::text[])
              as t(n, g, d, ph, e, a, pc, b, en, ep)`,
      [clinicId, cfg.city, P.name, P.gender, P.dob, P.phone, P.email, P.addr, P.pin, P.blood, P.ecName, P.ecPhone],
    );
    // Allergies on ~12 % of patients
    await c.query(
      `insert into patient_allergies (patient_id, allergen, clinic_id, severity)
       select p.id, ($2::text[])[1 + (p.id % array_length($2::text[], 1))::int], p.clinic_id,
              (array['mild', 'moderate', 'severe']::allergy_severity[])[1 + (p.id % 3)::int]
         from patients p where p.clinic_id = $1 and p.id % 8 = 0`,
      [clinicId, ALLERGENS],
    );
    // Three patient-portal logins linked to the first three patients
    for (let k = 1; k <= 3; k++) {
      const pu = await one<{ id: string }>(
        `insert into users (clinic_id, email, password_hash, full_name, role)
         select $1, $2, $3, full_name, 'patient' from patients where clinic_id = $1 and mrn = $4 returning id`,
        [clinicId, `patient${k}@${cfg.short}.demo`, hash, `OPD-${String(k).padStart(6, '0')}`]);
      await c.query('update patients set user_id = $1 where clinic_id = $2 and mrn = $3', [pu.id, clinicId, `OPD-${String(k).padStart(6, '0')}`]);
    }

    // Inputs for history.sql
    await c.query(`create temp table seed_profile (dept text primary key, pool text, icd_common text[], icd_seasonal text[],
                     med_ids bigint[], complaints text[], consult_min int, consult_max int, demand numeric) on commit drop`);
    for (const dept of Object.keys(cfg.departments)) {
      const p = PROFILES[dept]!;
      const medIds = p.meds.flatMap((b) => {
        const ids = medIdsByBrand.get(b);
        if (!ids) throw new Error(`seed profile ${dept}: medicine "${b}" is not in medicines.csv`);
        return ids;
      });
      await c.query(`insert into seed_profile values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [dept, p.pool, p.icdCommon, p.icdSeasonal, medIds, p.complaints, p.consult[0], p.consult[1], p.demand]);
    }
    await c.query(`create temp table seed_holidays (day date primary key) on commit drop`);
    await c.query(`insert into seed_holidays select unnest($1::date[])`, [HOLIDAYS]);

    // The past year, set-based, with user triggers off on the bulk tables (re-enabled before the live part)
    // Fresh rows inserted in this transaction have no planner statistics yet; without them section 1 of
    // history.sql picks a plan that is ~100x slower.
    await c.query('analyze departments, doctors, doctor_schedules, doctor_leaves, patients, users, lab_tests, beds, wards, seed_profile, seed_holidays');
    await c.query('select setseed($1)', [0.1 + index * 0.2]);
    for (const t of BULK_TABLES) await c.query(`alter table ${t} disable trigger user`);
    // Run section by section so a slow or failing step is easy to spot.
    const history = await readFile(`${SEEDS_DIR}history.sql`, 'utf8');
    for (const section of history.split(/\r?\n(?=-- -{20,}\r?\n-- \d+\.)/)) {
      const title = /-- (\d+\.[^\r\n]*)/.exec(section)?.[1]?.slice(0, 60) ?? 'setup';
      const t = Date.now();
      try {
        await c.query(section);
      } catch (err) {
        throw new Error(`history.sql section "${title}" failed: ${(err as Error).message}`, { cause: err });
      }
      if (process.env.SEED_TIMING) console.log(`    ${((Date.now() - t) / 1000).toFixed(1)} s  ${title}`);
    }
    for (const t of BULK_TABLES) await c.query(`alter table ${t} enable trigger user`);

    // The coming week (from now on), through book_appointment() so the real checks and triggers run.
    const live = await c.query<{ booked: number }>(`
      with candidates as (
        select d.user_id as doctor_id, dp.name as dept, (gs at time zone c.timezone) as slot_start, dd.day::date as day,
               random() as r   -- drawn per slot here: a filter on random() that only mentions the day ran once per day
          from doctors d
          join departments dp on dp.id = d.department_id
          join clinics c on c.id = d.clinic_id
          join doctor_schedules ds on ds.doctor_id = d.user_id
          cross join generate_series(current_date, current_date + 6, interval '1 day') as dd(day)
          cross join lateral generate_series(dd.day::date + ds.start_time,
                                             dd.day::date + ds.end_time - make_interval(mins => d.slot_minutes),
                                             make_interval(mins => d.slot_minutes)) gs
         where d.clinic_id = app_clinic_id()
           and extract(dow from dd.day) = ds.weekday
           and (gs at time zone c.timezone) > now() + interval '5 minutes'
           and not exists (select 1 from doctor_leaves l where l.doctor_id = d.user_id and l.leave_date = dd.day::date)
           and not exists (select 1 from seed_holidays h where h.day = dd.day::date)   -- qualified: a bare "day" here would mean h.day
      )
      -- count((x.appt).id), not count(*): with count(*) the planner drops the unused book_appointment() column
      -- and never calls it.
      select count((x.appt).id)::int as booked from (
        select book_appointment(
                 (select ids from s_pool where pool = sp.pool)[1 + floor(random() * array_length((select ids from s_pool where pool = sp.pool), 1))::int],
                 cd.doctor_id, cd.slot_start,
                 (array['walk_in', 'phone', 'phone', 'online']::booking_source[])[1 + floor(random() * 4)::int]) as appt
          from (select * from candidates order by slot_start) cd
          join seed_profile sp on sp.dept = cd.dept
         where cd.r < case when cd.day = current_date then 0.55 else 0.35 - (cd.day - current_date) * 0.03 end
      ) x`);

    await c.query('commit');
    const counts = await c.query<{ patients: number; appts: number }>(
      `select (select count(*)::int from patients where clinic_id = $1) as patients,
              (select count(*)::int from appointments where clinic_id = $1) as appts`, [clinicId]);
    console.log(`  ${cfg.name} (${cfg.slug}): ${counts.rows[0]!.patients} patients, ${counts.rows[0]!.appts} appointments ` +
      `(${live.rows[0]!.booked} upcoming via book_appointment), ${doctorIds.length} doctors, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  } catch (err) {
    await c.query('rollback');
    throw err;
  }
}

// ---------------------------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------------------------
runCli(async () => {
  if (env.NODE_ENV === 'production') throw new Error('Refusing to seed: NODE_ENV=production.');
  const target = await connectTarget(process.argv.slice(2));
  const c = target.client;
  const started = Date.now();
  try {
    const migrated = await c.query(`select 1 from information_schema.tables where table_name = 'schema_migrations'`);
    const views = migrated.rowCount ? await c.query(`select 1 from schema_migrations where version = '006'`) : { rowCount: 0 };
    if (!views.rowCount) throw new Error(`${target.database} is not migrated up to 006. Run: npm run db:migrate${target.envKey === 'DATABASE_URL_TEST' ? ' -- --test' : ''}`);
    const existing = await c.query<{ n: number }>('select count(*)::int as n from clinics');
    if (existing.rows[0]!.n > 0) {
      throw new Error(`${target.database} already has ${existing.rows[0]!.n} clinic(s). Seed only an empty database: npm run db:reset, then db:migrate, then db:seed.`);
    }

    console.log(`Seeding ${target.database} as ${target.role}`);
    await insertCatalogs(c);
    const meds = await c.query<{ id: string; brand_name: string }>('select id::text, brand_name from medicines order by id');
    const medIdsByBrand = new Map<string, string[]>();
    for (const m of meds.rows) medIdsByBrand.set(m.brand_name, [...(medIdsByBrand.get(m.brand_name) ?? []), m.id]);

    const hash = bcrypt.hashSync(DEMO_PASSWORD, 10);
    for (const [i, cfg] of CLINICS.entries()) await seedClinic(c, cfg, i, hash, medIdsByBrand);

    await c.query('refresh materialized view concurrently mv_monthly_clinic_stats');

    // Summary (the owner may read every clinic's rows; see the owner_read policies in 006)
    const tables = ['clinics', 'users', 'departments', 'doctors', 'doctor_schedules', 'patients', 'patient_allergies', 'appointments',
      'consultations', 'consultation_diagnoses', 'prescriptions', 'prescription_items', 'lab_orders', 'lab_order_items',
      'admissions', 'invoices', 'invoice_items', 'payments', 'audit_log', 'icd_codes', 'medicines'];
    const counts = await c.query(`select ${tables.map((t) => `(select count(*) from ${t})::int as "${t}"`).join(', ')}`);
    console.log('\nRow counts:');
    for (const [t, n] of Object.entries(counts.rows[0] as Record<string, number>)) console.log(`  ${t.padEnd(24)} ${n}`);

    const stats = await c.query(`
      select round(100.0 * count(*) filter (where status = 'no_show') / count(*) filter (where status in ('completed', 'no_show')), 1)::text as no_show_pct,
             round(100.0 * count(*) filter (where status = 'cancelled') / count(*), 1)::text as cancelled_pct,
             (select count(distinct date_trunc('month', day)) from v_daily_revenue)::int as revenue_months
        from appointments where slot_start < now()`);
    console.log('\nChecks:', stats.rows[0]);
    const peaks = await c.query(`
      select extract(hour from a.slot_start at time zone 'Asia/Kolkata')::int as hour, count(*)::int as visits
        from appointments a where a.status <> 'cancelled' group by 1 order by 1`);
    console.log('Visits by hour (IST):', peaks.rows.map((r) => `${r.hour}:00=${r.visits}`).join('  '));
    console.log(`\nDone in ${((Date.now() - started) / 1000).toFixed(1)} s. Demo logins: backend/db/seeds/README.md (password ${DEMO_PASSWORD}).`);
  } finally {
    await c.end();
  }
});
