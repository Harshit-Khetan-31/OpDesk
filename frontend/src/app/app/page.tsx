"use client";
import { CalendarPlus, Television } from "@phosphor-icons/react";
import { ButtonLink } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/Card";
import { DESK, useSession } from "@/features/auth/useSession";
import { DayStats } from "@/features/appointments/DayStats";
import { QueueLanes } from "@/features/appointments/QueueLanes";
import { StreamBadge } from "@/features/appointments/StreamBadge";
import { useQueueStream } from "@/features/appointments/useQueueStream";
import { formatDate, todayIn } from "@/lib/format";

export default function TodayPage() {
  const { data: s } = useSession();
  const today = todayIn(s?.clinic.timezone);
  const canBook = !!s && DESK.includes(s.user.role);
  const stream = useQueueStream();
  return (
    <>
      <PageHeader
        title="Today"
        sub={<span className="inline-flex flex-wrap items-center gap-x-3">{formatDate(today)}<StreamBadge state={stream} /></span>}
        actions={
          <>
            <ButtonLink href="/app/queue/board" target="_blank" rel="noopener" icon={<Television size={16} aria-hidden />}>TV board</ButtonLink>
            {canBook && <ButtonLink href="/app/book" variant="primary" icon={<CalendarPlus size={16} aria-hidden />}>Book a visit</ButtonLink>}
          </>
        }
      />
      <DayStats date={today} />
      <QueueLanes date={today} />
    </>
  );
}
