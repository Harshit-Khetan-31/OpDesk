"use client";
import { CalendarPlus } from "@phosphor-icons/react";
import { ButtonLink } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/Card";
import { DESK, useSession } from "@/features/auth/useSession";
import { DayStats } from "@/features/appointments/DayStats";
import { QueueLanes } from "@/features/appointments/QueueLanes";
import { formatDate, todayIn } from "@/lib/format";

export default function TodayPage() {
  const { data: s } = useSession();
  const today = todayIn(s?.clinic.timezone);
  const canBook = !!s && DESK.includes(s.user.role);
  return (
    <>
      <PageHeader
        title="Today"
        sub={`${formatDate(today)} · ${s?.clinic.name ?? ""} · updates every few seconds`}
        actions={canBook && <ButtonLink href="/app/book" variant="primary" icon={<CalendarPlus size={16} aria-hidden />}>Book a visit</ButtonLink>}
      />
      <DayStats date={today} />
      <QueueLanes date={today} />
    </>
  );
}
