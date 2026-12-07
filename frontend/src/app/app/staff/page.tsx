"use client";
import { ErrorState } from "@/components/ui/States";
import { ADMINS, useSession } from "@/features/auth/useSession";
import { StaffList } from "@/features/setup/StaffList";

export default function StaffPage() {
  const { data: s } = useSession();
  if (s && !ADMINS.includes(s.user.role))
    return <ErrorState error={new Error("Only the clinic owner and admins can manage staff.")} />;
  return <StaffList />;
}
