// One function per contract route that is implemented (contracts/API.md). Nothing else is called.
import { api } from "./client";
import type {
  Appointment, AppointmentStatus, BookingSource, Consultation, ConsultationInput, ConsultationView, IcdItem, LabOrder, LabTest, Medicine, Prescription, PrescriptionInput, Department, Doctor, Leave, Page, Patient, PatientInput,
  PatientListItem, QueueDoctor, Session, Slots, Staff, TimelineEntry,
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

export const departments = { list: () => api<{ items: Department[] }>("/departments") };

export const doctors = {
  list: (departmentId?: string) => api<{ items: Doctor[] }>("/doctors", { query: { departmentId } }),
  get: (id: string) => api<Doctor>(`/doctors/${id}`),
  slots: (id: string, date: string) => api<Slots>(`/doctors/${id}/slots`, { query: { date } }),
  leaves: (id: string) => api<{ items: Leave[] }>(`/doctors/${id}/leaves`),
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
