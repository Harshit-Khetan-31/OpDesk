"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { auth } from "@/lib/api/endpoints";
import type { Role } from "@/lib/api/types";

export const SESSION_KEY = ["session"] as const;

/** The signed-in user and clinic (GET /auth/me). 401 → data is null. */
export function useSession() {
  return useQuery({
    queryKey: SESSION_KEY,
    queryFn: async () => {
      try {
        return await auth.me();
      } catch (e) {
        if ((e as { status?: number }).status === 401) return null;
        throw e;
      }
    },
    staleTime: 60_000,
  });
}

export function useLogout() {
  const qc = useQueryClient();
  const router = useRouter();
  return async () => {
    await auth.logout().catch(() => undefined);
    qc.clear();
    router.replace("/login");
  };
}

export const STAFF: Role[] = ["owner", "admin", "receptionist", "doctor"];
export const DESK: Role[] = ["owner", "admin", "receptionist"];

/**
 * May this session act on (or open the record of) a visit of `doctorId`? The desk may act on every visit; a doctor
 * only on its own, because the API answers 404 for another doctor's visit (contracts/API.md, appointments and
 * consultations rules). Use it to hide buttons the server would refuse.
 */
export function canActOn(s: { user: { id: string; role: Role } } | null | undefined, doctorId: string): boolean {
  if (!s) return false;
  return DESK.includes(s.user.role) || (s.user.role === "doctor" && s.user.id === doctorId);
}
export const ADMINS: Role[] = ["owner", "admin"];
export const ROLE_LABEL: Record<Role, string> = {
  owner: "Owner",
  admin: "Admin",
  receptionist: "Reception",
  doctor: "Doctor",
  patient: "Patient",
};
