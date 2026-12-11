// Mirrors contracts/API.md by hand (frontend conventions rule 1). Ids and money are strings.
export type Role = "owner" | "admin" | "receptionist" | "doctor" | "patient";

export interface User { id: string; fullName: string; email: string; role: Role }
export interface Clinic { id: string; name: string; slug: string; timezone: string }
export interface Session { user: User; clinic: Clinic }

export interface Page<T> { items: T[]; nextCursor: string | null }

// ---- Staff and setup
export interface Staff {
  id: string; fullName: string; email: string; phone: string | null; role: Role;
  isActive: boolean; lastLoginAt: string | null; createdAt: string;
}
export interface Department { id: string; name: string; description: string | null; doctorCount: number }
export interface ScheduleBlock { weekday: number; startTime: string; endTime: string }
export interface Doctor {
  id: string; fullName: string; email: string; phone: string | null; isActive: boolean;
  departmentId: string; departmentName: string; medicalRegNo: string; qualification: string;
  consultationFee: string; slotMinutes: number; roomLabel: string | null; experienceYears: number | null;
  schedule: ScheduleBlock[];
}
export interface NewDoctorInput {
  fullName: string; email: string; password: string; phone?: string; departmentId: string;
  medicalRegNo: string; qualification: string; consultationFee: string; slotMinutes: number;
  roomLabel?: string; experienceYears?: number;
}
export interface Slot { start: string; end: string; available: boolean }
export interface Slots { doctorId: string; date: string; onLeave: boolean; slotMinutes: number; slots: Slot[] }
export interface Leave { id: string; leaveDate: string; reason: string | null }

// ---- Patients
export type Gender = "female" | "male" | "other" | "undisclosed";
export type BloodGroup = "A+" | "A-" | "B+" | "B-" | "AB+" | "AB-" | "O+" | "O-";
export type Severity = "mild" | "moderate" | "severe";
export interface PatientListItem {
  id: string; mrn: string; fullName: string; gender: Gender; dateOfBirth: string; phone: string;
  city: string | null; match: "mrn" | "phone" | "name" | "similar" | null;
}
export interface Allergy { allergen: string; severity: Severity; notes: string | null }
export interface Patient {
  id: string; mrn: string; fullName: string; gender: Gender; dateOfBirth: string; phone: string;
  email: string | null; addressLine: string | null; city: string | null; pincode: string | null;
  bloodGroup: BloodGroup | null; emergencyContactName: string | null; emergencyContactPhone: string | null;
  createdAt: string; allergies: Allergy[];
  summary: { visits: number; lastVisit: string | null; totalBilled: string; outstanding: string };
}
export interface PatientInput {
  fullName: string; gender: Gender; dateOfBirth: string; phone: string;
  email?: string | null; addressLine?: string | null; city?: string | null; pincode?: string | null;
  bloodGroup?: BloodGroup | null; emergencyContactName?: string | null; emergencyContactPhone?: string | null;
  allergies?: { allergen: string; severity: Severity; notes?: string | null }[];
}
export type TimelineKind = "appointment" | "prescription" | "lab_order" | "invoice" | "admission";
export interface TimelineEntry {
  kind: TimelineKind; id: string; at: string; title: string; status: string | null;
  detail: Record<string, unknown>;
}

// ---- Appointments
export type AppointmentStatus = "booked" | "checked_in" | "in_consultation" | "completed" | "cancelled" | "no_show";
export type BookingSource = "walk_in" | "phone" | "online";
export interface Appointment {
  id: string;
  patient: { id: string; fullName: string; mrn: string };
  doctor: { id: string; fullName: string; room: string | null };
  slotStart: string; slotEnd: string; visitDate: string; tokenNo: number;
  status: AppointmentStatus; source: BookingSource; reason: string | null;
  checkedInAt: string | null; calledAt: string | null; completedAt: string | null; cancelledAt: string | null;
}

// ---- Queue
export interface QueueDoctor {
  doctorId: string; name: string; room: string | null;
  nowServing: { appointmentId: string; tokenNo: number; patientName: string; since: string } | null;
  waiting: { appointmentId: string; tokenNo: number; patientName: string; checkedInAt: string }[];
  bookedCount: number; completedCount: number; avgWaitMinutes: number | null;
}
export interface QueueEvent { appointmentId: string; doctorId: string; status: AppointmentStatus; tokenNo: number; visitDate: string }

// ---- Consultations, prescriptions, lab
export interface Vitals {
  bpSystolic: number | null; bpDiastolic: number | null; pulse: number | null;
  temperatureC: number | null; weightKg: number | null; spo2: number | null;
}
export type Timing = "before_food" | "after_food" | "any";
export interface PrescriptionItem {
  lineNo: number; medicineId: string; medicine: string; dose: string; frequency: string;
  durationDays: number; timing: Timing; instructions: string | null;
}
export interface Prescription { id: string; advice: string | null; items: PrescriptionItem[] }
export interface LabItem {
  labTestId: string; code: string; name: string; priceAtOrder: string; resultValue: string | null; isAbnormal: boolean | null;
}
export interface LabOrder { id: string; status: string; orderedAt: string; items: LabItem[] }
export interface Consultation {
  id: string; appointmentId: string; chiefComplaint: string; notes: string | null; vitals: Vitals; followUpDate: string | null;
  diagnoses: { icdCode: string; title: string; isPrimary: boolean }[];
  prescription: Prescription | null; labOrders: LabOrder[];
}
export interface ConsultationView {
  appointment: Appointment;
  consultation: Consultation | null;
  patient: { id: string; fullName: string; mrn: string; dateOfBirth: string; gender: Gender; bloodGroup: BloodGroup | null; allergies: Allergy[] };
  history: { appointmentId: string; visitDate: string; doctorName: string; chiefComplaint: string | null; diagnosis: string | null }[];
}
export interface ConsultationInput {
  chiefComplaint: string; notes?: string; vitals?: Partial<Vitals>;
  diagnoses: { icdCode: string; isPrimary: boolean }[]; followUpDate?: string;
}
export interface PrescriptionInput {
  advice?: string;
  items: { medicineId: string; dose: string; frequency: string; durationDays: number; timing: Timing; instructions?: string }[];
}
export interface IcdItem { code: string; title: string }
export interface Medicine { id: string; genericName: string; brandName: string; form: string; strength: string }
export interface LabTest { id: string; code: string; name: string; price: string; sampleType: string | null; unit: string | null; referenceRange: string | null; turnaroundHours: number | null }

// ---- Billing
export type InvoiceStatus = "draft" | "issued" | "partially_paid" | "paid" | "void";
export type PaymentMethod = "cash" | "upi" | "card" | "insurance";
export interface InvoiceRow {
  id: string; invoiceNo: string; status: InvoiceStatus; patient: { id: string; fullName: string; mrn: string };
  total: string; amountPaid: string; amountDue: string; issuedAt: string | null; createdAt: string;
}
export interface Invoice {
  id: string; invoiceNo: string; status: InvoiceStatus; patient: { id: string; fullName: string; mrn: string };
  appointmentId: string | null; admissionId: string | null;
  items: { lineNo: number; itemType: string; description: string; quantity: string; unitPrice: string; amount: string }[];
  subtotal: string; discount: string; tax: string; total: string; amountPaid: string; amountDue: string;
  payments: { id: string; amount: string; method: PaymentMethod; reference: string | null; paidAt: string; receivedBy: string }[];
  issuedAt: string | null; createdAt: string; notes: string | null;
}

// ---- Analytics (owner, admin)
export interface Period { from: string; to: string }
export interface Kpis {
  period: Period; previous: Period; revenue: string; revenuePrev: string; visits: number; visitsPrev: number;
  noShowRate: number | null; noShowRatePrev: number | null; avgWaitMinutes: number | null; bedOccupancy: number | null;
}
export interface RevenuePoint { date: string; invoiced: string; collected: string }
export interface DoctorLoadRow {
  doctorId: string; name: string; department: string; booked: number; completed: number; noShows: number;
  avgConsultMinutes: number | null; avgWaitMinutes: number | null;
}
export interface HeatCellData { weekday: number; hour: number; rate: number; total: number; noShows: number }
export interface DiagnosisRow { icdCode: string; title: string; count: number; rank: number }
export interface WardRow { wardId: string; name: string; wardType: string; beds: number; occupied: number; free: number; rate: number }
export interface OutstandingRow { invoiceId: string; invoiceNo: string; patientName: string; mrn: string; status: string; due: string; daysOverdue: number }
