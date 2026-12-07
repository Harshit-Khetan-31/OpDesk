"use client";
import { CalendarPlus } from "@phosphor-icons/react";
import { ButtonLink } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/Card";
import { DESK, useSession } from "@/features/auth/useSession";
import { DayTable } from "@/features/appointments/DayTable";

export default function AppointmentsPage() {
  const { data: s } = useSession();
  const canBook = !!s && DESK.includes(s.user.role);
  return (
    <>
      <PageHeader
        title="Appointments"
        sub="The register for any day. Move a visit along with one click."
        actions={canBook && <ButtonLink href="/app/book" variant="primary" icon={<CalendarPlus size={16} aria-hidden />}>Book a visit</ButtonLink>}
      />
      <DayTable tz={s?.clinic.timezone} />
    </>
  );
}
