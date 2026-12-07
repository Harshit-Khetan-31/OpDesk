// Analytics: the dashboard numbers. SQL: db/queries/analytics/*.sql. Contract: contracts/API.md "Analytics".
// Everything is computed by the database (money as text, rates rounded in SQL); nothing is added up here.
// Every call runs in one withTenant transaction: first the period is resolved (defaults in the clinic's own
// timezone), then the endpoint's query runs with explicit dates. The CSV export reuses the same read functions.
import type pg from 'pg';
import { sql } from '../db/sql.js';
import { withTenant } from '../db/tx.js';
import type { CsvValue } from '../lib/csv.js';
import { AppError } from '../lib/errors.js';
import type { SessionClaims } from '../lib/session.js';

export interface Filters {
  from?: string | undefined;
  to?: string | undefined;
  doctorId?: string | undefined;
  departmentId?: string | undefined;
}

interface Range { from: string; to: string; prevFrom: string; prevTo: string }

const MAX_DAYS = 366;

async function resolveRange(c: pg.PoolClient, f: Filters): Promise<Range> {
  const r = (await c.query<{ from_date: string; to_date: string; days: number; prev_from: string; prev_to: string }>(
    sql('analytics/period'), [f.from ?? null, f.to ?? null])).rows[0]!;
  if (r.days < 1) throw new AppError(400, 'invalid', 'Check the highlighted fields.', { to: 'The end date must not be before the start date.' });
  if (r.days > MAX_DAYS) throw new AppError(400, 'invalid', 'Check the highlighted fields.', { from: `Choose at most ${MAX_DAYS} days.` });
  return { from: r.from_date, to: r.to_date, prevFrom: r.prev_from, prevTo: r.prev_to };
}

/** Runs `fn` with the resolved range inside one tenant transaction. */
const inRange = <T>(auth: SessionClaims, f: Filters, fn: (c: pg.PoolClient, r: Range) => Promise<T>): Promise<T> =>
  withTenant(auth, async (c) => fn(c, await resolveRange(c, f)));

/** The doctor and department filter parameters, in the order the queries expect them. */
const who = (f: Filters) => [f.doctorId ?? null, f.departmentId ?? null] as const;

// ---- the reads (one per query file) --------------------------------------------------------------
interface KpiRow {
  revenue: string; revenue_prev: string; visits: number; visits_prev: number;
  no_show_rate: number | null; no_show_rate_prev: number | null; avg_wait_minutes: number | null; bed_occupancy: number | null;
}
async function kpis(c: pg.PoolClient, r: Range, f: Filters) {
  const k = (await c.query<KpiRow>(sql('analytics/kpis'), [r.from, r.to, r.prevFrom, r.prevTo, ...who(f)])).rows[0]!;
  return {
    period: { from: r.from, to: r.to },
    previous: { from: r.prevFrom, to: r.prevTo },
    revenue: k.revenue, revenuePrev: k.revenue_prev,
    visits: k.visits, visitsPrev: k.visits_prev,
    noShowRate: k.no_show_rate, noShowRatePrev: k.no_show_rate_prev,
    avgWaitMinutes: k.avg_wait_minutes, bedOccupancy: k.bed_occupancy,
  };
}

export interface RevenuePoint { date: string; invoiced: string; collected: string }
async function revenueTrend(c: pg.PoolClient, r: Range) {
  const rows = (await c.query<{ series: 'current' | 'previous'; day: string; invoiced: string; collected: string }>(
    sql('analytics/revenue_trend'), [r.from, r.to, r.prevFrom, r.prevTo])).rows;
  const point = (x: (typeof rows)[number]): RevenuePoint => ({ date: x.day, invoiced: x.invoiced, collected: x.collected });
  return {
    points: rows.filter((x) => x.series === 'current').map(point),
    previous: rows.filter((x) => x.series === 'previous').map(point),
  };
}

export interface DoctorLoadRow {
  doctorId: string; name: string; department: string; booked: number; completed: number; noShows: number;
  avgConsultMinutes: number | null; avgWaitMinutes: number | null;
}
async function doctorLoad(c: pg.PoolClient, r: Range, f: Filters) {
  const rows = (await c.query<{
    doctor_id: string; name: string; department: string; booked: number; completed: number; no_shows: number;
    avg_consult_minutes: number | null; avg_wait_minutes: number | null;
  }>(sql('analytics/doctor_load'), [r.from, r.to, ...who(f)])).rows;
  return {
    rows: rows.map((x): DoctorLoadRow => ({
      doctorId: x.doctor_id, name: x.name, department: x.department, booked: x.booked, completed: x.completed, noShows: x.no_shows,
      avgConsultMinutes: x.avg_consult_minutes, avgWaitMinutes: x.avg_wait_minutes,
    })),
  };
}

async function heatmap(c: pg.PoolClient, r: Range, f: Filters) {
  const rows = (await c.query<{ weekday: number; hour: number; rate: number; total: number; no_shows: number }>(
    sql('analytics/heatmap'), [r.from, r.to, ...who(f)])).rows;
  return { cells: rows.map((x) => ({ weekday: x.weekday, hour: x.hour, rate: x.rate, total: x.total, noShows: x.no_shows })) };
}

export interface DiagnosisRow { icdCode: string; title: string; count: number; rank: number }
async function topDiagnoses(c: pg.PoolClient, r: Range, f: Filters) {
  const rows = (await c.query<{ icd_code: string; title: string; cases: number; rank_no: number }>(
    sql('analytics/top_diagnoses'), [r.from, r.to, ...who(f)])).rows;
  return { rows: rows.map((x): DiagnosisRow => ({ icdCode: x.icd_code, title: x.title, count: x.cases, rank: x.rank_no })) };
}

// Beds and outstanding invoices are "as of now": the period is validated like everywhere else but not used.
async function bedOccupancy(c: pg.PoolClient) {
  const rows = (await c.query<{ ward_id: string; name: string; ward_type: string; beds: number; occupied: number; free: number; rate: number | null }>(
    sql('analytics/beds'))).rows;
  return { wards: rows.map((x) => ({ wardId: x.ward_id, name: x.name, wardType: x.ward_type, beds: x.beds, occupied: x.occupied, free: x.free, rate: x.rate })) };
}

export interface OutstandingRow {
  invoiceId: string; invoiceNo: string; patientName: string; mrn: string; status: string; due: string; daysOverdue: number;
}
async function outstanding(c: pg.PoolClient) {
  const rows = (await c.query<{ invoice_id: string; invoice_no: string; patient_name: string; mrn: string; status: string; due: string; days_overdue: number }>(
    sql('analytics/outstanding'))).rows;
  return {
    rows: rows.map((x): OutstandingRow => ({
      invoiceId: x.invoice_id, invoiceNo: x.invoice_no, patientName: x.patient_name, mrn: x.mrn, status: x.status, due: x.due, daysOverdue: x.days_overdue,
    })),
  };
}

// ---- the endpoints ---------------------------------------------------------------------------------
export const getKpis = (auth: SessionClaims, f: Filters) => inRange(auth, f, (c, r) => kpis(c, r, f));
export const getRevenueTrend = (auth: SessionClaims, f: Filters) => inRange(auth, f, (c, r) => revenueTrend(c, r));
export const getDoctorLoad = (auth: SessionClaims, f: Filters) => inRange(auth, f, (c, r) => doctorLoad(c, r, f));
export const getHeatmap = (auth: SessionClaims, f: Filters) => inRange(auth, f, (c, r) => heatmap(c, r, f));
export const getTopDiagnoses = (auth: SessionClaims, f: Filters) => inRange(auth, f, (c, r) => topDiagnoses(c, r, f));
export const getBedOccupancy = (auth: SessionClaims, f: Filters) => inRange(auth, f, (c) => bedOccupancy(c));
export const getOutstanding = (auth: SessionClaims, f: Filters) => inRange(auth, f, (c) => outstanding(c));

// ---- CSV -----------------------------------------------------------------------------------------
export const CSV_REPORTS = ['revenue', 'doctor-load', 'diagnoses', 'outstanding'] as const;
export type CsvReport = (typeof CSV_REPORTS)[number];

export interface CsvTable { filename: string; header: string[]; rows: CsvValue[][] }

/** The same reads as the JSON endpoints, shaped as a header row and rows (the route writes them one by one). */
export const getCsvTable = (auth: SessionClaims, report: CsvReport, f: Filters): Promise<CsvTable> =>
  inRange(auth, f, async (c, r): Promise<CsvTable> => {
    const file = `${report}-${r.from}-${r.to}.csv`;
    switch (report) {
      case 'revenue': {
        const { points } = await revenueTrend(c, r);
        return { filename: file, header: ['date', 'invoiced', 'collected'], rows: points.map((p) => [p.date, p.invoiced, p.collected]) };
      }
      case 'doctor-load': {
        const { rows } = await doctorLoad(c, r, f);
        return {
          filename: file,
          header: ['doctorId', 'name', 'department', 'booked', 'completed', 'noShows', 'avgConsultMinutes', 'avgWaitMinutes'],
          rows: rows.map((x) => [x.doctorId, x.name, x.department, x.booked, x.completed, x.noShows, x.avgConsultMinutes, x.avgWaitMinutes]),
        };
      }
      case 'diagnoses': {
        const { rows } = await topDiagnoses(c, r, f);
        return { filename: file, header: ['icdCode', 'title', 'count', 'rank'], rows: rows.map((x) => [x.icdCode, x.title, x.count, x.rank]) };
      }
      case 'outstanding': {
        const { rows } = await outstanding(c);
        return {
          filename: file,
          header: ['invoiceId', 'invoiceNo', 'patientName', 'mrn', 'status', 'due', 'daysOverdue'],
          rows: rows.map((x) => [x.invoiceId, x.invoiceNo, x.patientName, x.mrn, x.status, x.due, x.daysOverdue]),
        };
      }
    }
  });
