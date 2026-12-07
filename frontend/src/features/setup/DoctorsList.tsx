"use client";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/States";
import { doctors } from "@/lib/api/endpoints";
import type { Doctor } from "@/lib/api/types";
import { formatMoney } from "@/lib/format";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const t = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return `${(h! % 12) || 12}${m ? `:${String(m).padStart(2, "0")}` : ""}${h! >= 12 ? "pm" : "am"}`;
};

/** Weekly strip: one cell per weekday, with the session times under it. */
function Week({ d }: { d: Doctor }) {
  return (
    <>
    <ul className="divide-y divide-rule text-body md:hidden" aria-label={`${d.fullName}'s weekly schedule`}>
      {DAYS.map((name, i) => {
        const blocks = d.schedule.filter((b) => b.weekday === i);
        return (
          <li key={name} className="flex items-baseline justify-between gap-3 py-1.5">
            <span className="w-10 font-medium text-ink-2">{name}</span>
            <span className="flex-1 text-right font-mono text-caption text-ink">
              {blocks.length === 0 ? <span className="text-ink-3">No session</span> : blocks.map((b) => `${t(b.startTime)}–${t(b.endTime)}`).join(" · ")}
            </span>
          </li>
        );
      })}
    </ul>
    <ol className="hidden grid-cols-7 gap-px overflow-hidden rounded-sm bg-rule text-center md:grid" aria-label={`${d.fullName}'s weekly schedule (grid)`}>
      {DAYS.map((name, i) => {
        const blocks = d.schedule.filter((b) => b.weekday === i);
        return (
          <li key={name} className={blocks.length ? "bg-raised" : "bg-sunk"}>
            <p className="py-1 text-caption font-medium text-ink-2">{name}</p>
            <div className="min-h-9 px-0.5 pb-1.5">
              {blocks.length === 0 ? <span className="text-caption text-ink-3">—</span> : blocks.map((b, j) => (
                <p key={j} className="font-mono text-caption leading-4 text-ink">{t(b.startTime)}–{t(b.endTime)}</p>
              ))}
            </div>
          </li>
        );
      })}
    </ol>
    </>
  );
}

export function DoctorsList() {
  const q = useQuery({ queryKey: ["doctors"], queryFn: () => doctors.list(), select: (d) => d.items });
  if (q.isPending)
    return <div className="grid gap-4 xl:grid-cols-2" role="status" aria-label="Loading doctors">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-44" />)}</div>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (q.data.length === 0) return <div className="rounded-lg bg-raised shadow-hair"><EmptyState title="No doctors yet" className="">Doctors added by the clinic owner appear here.</EmptyState></div>;
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      {q.data.map((d) => (
        <Card key={d.id} className="flex flex-col gap-4">
          <header className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-title font-medium text-ink">{d.fullName}</h2>
              <p className="text-body text-ink-2">{d.qualification} · {d.departmentName}</p>
            </div>
            {!d.isActive && <Badge tone="muted">Inactive</Badge>}
          </header>
          <dl className="grid grid-cols-3 gap-3 text-body">
            <div><dt className="text-caption text-ink-3">Room</dt><dd className="text-ink">{d.roomLabel ?? "—"}</dd></div>
            <div><dt className="text-caption text-ink-3">Fee</dt><dd className="font-mono text-ink">{formatMoney(d.consultationFee)}</dd></div>
            <div><dt className="text-caption text-ink-3">Slot</dt><dd className="font-mono text-ink">{d.slotMinutes} min</dd></div>
          </dl>
          <Week d={d} />
          <p className="font-mono text-caption text-ink-3">{d.medicalRegNo}</p>
        </Card>
      ))}
    </div>
  );
}
