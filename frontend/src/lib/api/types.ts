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
