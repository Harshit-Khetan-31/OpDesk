// One function per contract route that is implemented (contracts/API.md). Nothing else is called.
import { api, API_URL, URL_BASE } from "./client";
import type {
  Appointment, AppointmentStatus, DiagnosisRow, DoctorLoadRow, HeatCellData, Kpis, OutstandingRow, RevenuePoint, WardRow, Invoice, InvoiceRow, InvoiceStatus, PaymentMethod, BookingSource, Consultation, ConsultationInput, ConsultationView, IcdItem, LabOrder, LabTest, Medicine, Prescription, PrescriptionInput, Department, Doctor, Leave, Page, Patient, PatientInput,
  NewDoctorInput, PatientListItem, QueueDoctor, ScheduleBlock, Session, Slots, Staff, TimelineEntry,
} from "./types";

export const auth = {
  me: () => api<Session>("/auth/me"),
  login: (body: { clinicSlug: string; email: string; password: string }) =>
    api<Session>("/auth/login", { method: "POST", body }),
  signup: (body: {
    clinic: { name: string; slug: string; city: string; state: string; phone?: string };
    owner: { fullName: string; email: string; password: string };
  }) => api<Session>("/auth/signup-clinic", { method: "POST", body }),
  logout: () => api<void>("/auth/logout", { method: "POST" }),
};

export const staff = {
  list: () => api<{ items: Staff[] }>("/staff"),
  create: (body: { fullName: string; email: string; role: "admin" | "receptionist"; phone?: string; password: string }) =>
    api<Staff>("/staff", { method: "POST", body }),
  update: (id: string, body: { role?: "admin" | "receptionist"; isActive?: boolean }) =>
    api<Staff>(`/staff/${id}`, { method: "PATCH", body }),
};

export const departments = {
  list: () => api<{ items: Department[] }>("/departments"),
  create: (body: { name: string; description?: string }) => api<Department>("/departments", { method: "POST", body }),
};

export const doctors = {
  list: (departmentId?: string) => api<{ items: Doctor[] }>("/doctors", { query: { departmentId } }),
  get: (id: string) => api<Doctor>(`/doctors/${id}`),
  slots: (id: string, date: string) => api<Slots>(`/doctors/${id}/slots`, { query: { date } }),
  leaves: (id: string) => api<{ items: Leave[] }>(`/doctors/${id}/leaves`),
  create: (body: NewDoctorInput) => api<Doctor>("/doctors", { method: "POST", body }),
  setSchedule: (id: string, blocks: ScheduleBlock[]) =>
    api<{ blocks: ScheduleBlock[] }>(`/doctors/${id}/schedule`, { method: "PUT", body: { blocks } }),
};

export const patients = {
  search: (q: string, cursor?: string | null, limit = 25) =>
    api<Page<PatientListItem>>("/patients", { query: { q, cursor: cursor ?? undefined, limit } }),
  get: (id: string) => api<Patient>(`/patients/${id}`),
  create: (body: PatientInput) => api<Patient>("/patients", { method: "POST", body }),
  update: (id: string, body: Partial<PatientInput>) => api<Patient>(`/patients/${id}`, { method: "PATCH", body }),
  timeline: (id: string, cursor?: string | null, limit = 20) =>
    api<Page<TimelineEntry>>(`/patients/${id}/timeline`, { query: { cursor: cursor ?? undefined, limit } }),
};

export const appointments = {
  day: (q: { date?: string; doctorId?: string; status?: AppointmentStatus[] }) =>
    api<{ items: Appointment[] }>("/appointments", {
      query: { date: q.date, doctorId: q.doctorId, status: q.status?.length ? q.status.join(",") : undefined },
    }),
  book: (body: { patientId?: string; doctorId: string; slotStart: string; source: BookingSource; reason?: string }) =>
    api<Appointment>("/appointments", { method: "POST", body }),
  setStatus: (id: string, status: AppointmentStatus) =>
    api<Appointment>(`/appointments/${id}/status`, { method: "POST", body: { status } }),
};

export const queue = {
  today: (doctorId?: string) => api<{ doctors: QueueDoctor[] }>("/queue/today", { query: { doctorId } }),
  callNext: (doctorId: string) => api<Appointment>(`/queue/${doctorId}/call-next`, { method: "POST" }),
};

export const consultations = {
  view: (appointmentId: string) => api<ConsultationView>(`/consultations/by-appointment/${appointmentId}`),
  save: (appointmentId: string, body: ConsultationInput) =>
    api<Consultation>(`/consultations/by-appointment/${appointmentId}`, { method: "PUT", body }),
  prescription: (id: string, body: PrescriptionInput) => api<Prescription>(`/consultations/${id}/prescription`, { method: "PUT", body }),
  labOrder: (id: string, labTestIds: string[]) => api<LabOrder>(`/consultations/${id}/lab-orders`, { method: "POST", body: { labTestIds } }),
  complete: (id: string) => api<{ invoiceId: string; invoiceNo: string; total: string }>(`/consultations/${id}/complete`, { method: "POST" }),
};

export const catalog = {
  icd: (q: string) => api<{ items: IcdItem[] }>("/catalog/icd", { query: { q } }),
  medicines: (q: string) => api<{ items: Medicine[] }>("/catalog/medicines", { query: { q } }),
  labTests: () => api<{ items: LabTest[] }>("/lab-tests"),
};

export const invoices = {
  list: (q: { status?: InvoiceStatus; cursor?: string | null; limit?: number }) =>
    api<Page<InvoiceRow>>("/invoices", { query: { status: q.status, cursor: q.cursor ?? undefined, limit: q.limit ?? 25 } }),
  get: (id: string) => api<Invoice>(`/invoices/${id}`),
  pay: (id: string, body: { amount: string; method: PaymentMethod; reference?: string }) =>
    api<Invoice>(`/invoices/${id}/payments`, { method: "POST", body }),
  pdfUrl: (id: string) => `${API_URL}/api/v1/invoices/${id}/pdf`,
};

export interface AnalyticsQuery { from: string; to: string; doctorId?: string | undefined }
const aq = (q: AnalyticsQuery) => ({ from: q.from, to: q.to, doctorId: q.doctorId });
export const analytics = {
  kpis: (q: AnalyticsQuery) => api<Kpis>("/analytics/kpis", { query: aq(q) }),
  revenueTrend: (q: AnalyticsQuery) => api<{ points: RevenuePoint[]; previous: RevenuePoint[] }>("/analytics/revenue-trend", { query: aq(q) }),
  doctorLoad: (q: AnalyticsQuery) => api<{ rows: DoctorLoadRow[] }>("/analytics/doctor-load", { query: aq(q) }),
  heatmap: (q: AnalyticsQuery) => api<{ cells: HeatCellData[] }>("/analytics/no-show-heatmap", { query: aq(q) }),
  topDiagnoses: (q: AnalyticsQuery) => api<{ rows: DiagnosisRow[] }>("/analytics/top-diagnoses", { query: aq(q) }),
  beds: () => api<{ wards: WardRow[] }>("/analytics/bed-occupancy"),
  outstanding: () => api<{ rows: OutstandingRow[] }>("/analytics/outstanding"),
  csvUrl: (report: "revenue" | "doctor-load" | "diagnoses" | "outstanding", q: AnalyticsQuery) => {
    const u = new URL(`${API_URL}/api/v1/analytics/export.csv`, URL_BASE);
    u.searchParams.set("report", report); u.searchParams.set("from", q.from); u.searchParams.set("to", q.to);
    if (q.doctorId) u.searchParams.set("doctorId", q.doctorId);
    return u.toString();
  },
};

export interface DbmsOverview {
  tables: { name: string; rows: number }[]; views: { name: string; sql: string }[];
  triggers: { name: string; table: string; sql: string }[]; functions: { name: string; sql: string }[];
  indexes: { name: string; table: string; sql: string }[];
}
export const dbms = {
  overview: () => api<DbmsOverview>("/dbms/overview"),
  concurrency: () => api<{ attempts: number; succeeded: number; rejected: number; errors: Record<string, number>; slot: { doctor: string; start: string }; cleanedUp: boolean }>("/dbms/demo/concurrency", { method: "POST" }),
  rollback: () => api<{ before: Cnt; afterFailedAttempt: Cnt; insideSuccessfulAttempt: Cnt; after: Cnt; failure: { code: string; message: string } | null; rolledBack: boolean }>("/dbms/demo/rollback", { method: "POST" }),
  explain: (queryId: "day-list" | "payments-range") => api<{ queryId: string; sql: string; planBefore: string[]; planAfter: string[]; msBefore: number; msAfter: number }>("/dbms/demo/explain", { method: "POST", body: { queryId } }),
  rls: () => api<{ rows: { context: string; patients: number; appointments: number }[] }>("/dbms/demo/rls", { method: "POST" }),
};
interface Cnt { openAdmissions: number; invoices: number }

export interface AskAnswer {
  sql: string; columns: { name: string; type: string }[]; rows: (string | number | boolean | null)[][];
  chart: { kind: "line" | "bar" | "table" | "number"; x?: string; y?: string }; summary: string; mode: "mock" | "live";
}
export const ask = {
  ask: (question: string) => api<AskAnswer>("/ask", { method: "POST", body: { question } }),
  suggestions: () => api<{ items: string[] }>("/ask/suggestions"),
  history: () => api<{ items: { id: string; question: string; status: string; rowCount: number | null; createdAt: string }[] }>("/ask/history"),
};
