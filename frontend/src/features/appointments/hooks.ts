"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { isApiError } from "@/lib/api/client";
import { appointments, queue } from "@/lib/api/endpoints";
import type { Appointment, AppointmentStatus } from "@/lib/api/types";

/** The day list. `live` adds a slow 30 s refresh as a safety net behind the live stream (useQueueStream). */
export function useDay(date: string, opts: { doctorId?: string; status?: AppointmentStatus[]; live?: boolean } = {}) {
  return useQuery({
    queryKey: ["appointments", "day", date, opts.doctorId ?? "", (opts.status ?? []).join(",")],
    queryFn: () => appointments.day({ date, doctorId: opts.doctorId, status: opts.status }),
    select: (d) => d.items,
    refetchInterval: opts.live ? 30_000 : false, // safety net; the SSE stream does the instant updates
    placeholderData: (prev) => prev,
  });
}

const VERB: Record<AppointmentStatus, string> = {
  booked: "Booked",
  checked_in: "Checked in",
  in_consultation: "Called in",
  completed: "Completed",
  cancelled: "Cancelled",
  no_show: "Marked no-show",
};

/** Moves an appointment through the state machine; the API's 409 message is shown as-is. */
export function useSetStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: AppointmentStatus }) => appointments.setStatus(id, status),
    onSuccess: (a: Appointment) => {
      qc.invalidateQueries({ queryKey: ["appointments"] });
      toast.success(`${VERB[a.status]} · Token ${a.tokenNo} · ${a.patient.fullName}`);
    },
    onError: (e) => {
      toast.error(isApiError(e, "invalid_transition") ? "That visit has already moved on. Refreshing the list." : e instanceof Error ? e.message : "Couldn't update the visit.");
      qc.invalidateQueries({ queryKey: ["appointments"] });
    },
  });
}

export interface Action { status: AppointmentStatus; label: string; variant: "primary" | "secondary" | "ghost" | "danger" }

/** Legal next steps from each status (mirrors set_appointment_status in migration 005). */
export function actionsFor(status: AppointmentStatus): Action[] {
  switch (status) {
    case "booked":
      return [
        { status: "checked_in", label: "Check in", variant: "primary" },
        { status: "no_show", label: "No-show", variant: "ghost" },
        { status: "cancelled", label: "Cancel", variant: "danger" },
      ];
    case "checked_in":
      return [
        { status: "in_consultation", label: "Call in", variant: "primary" },
        { status: "no_show", label: "No-show", variant: "ghost" },
        { status: "cancelled", label: "Cancel", variant: "danger" },
      ];
    case "in_consultation":
      return []; // completing a visit issues its bill, so it happens on the consultation screen
    default:
      return [];
  }
}

/** "Call next" for one doctor: the server picks the lowest checked-in token and refuses if someone is in the room. */
export function useCallNext() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (doctorId: string) => queue.callNext(doctorId),
    onSuccess: (a: Appointment) => {
      qc.invalidateQueries({ queryKey: ["appointments"] });
      toast.success(`Token ${a.tokenNo} called in · ${a.patient.fullName}`);
    },
    onError: (e) => {
      toast.error(e instanceof Error ? e.message : "Couldn't call the next patient.");
      qc.invalidateQueries({ queryKey: ["appointments"] });
    },
  });
}
