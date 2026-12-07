"use client";
import { Eyebrow } from "@/components/ui/Card";
import { Skeleton } from "@/components/ui/States";
import { useDay } from "./hooks";

/** Counts for the day, from the same list (no extra endpoint). */
export function DayStats({ date }: { date: string }) {
  const q = useDay(date, { live: true });
  const items = q.data ?? [];
  const n = (s: string) => items.filter((a) => a.status === s).length;
  const cells = [
    { label: "On the register", value: items.length - n("cancelled") },
    { label: "Waiting", value: n("checked_in") },
    { label: "In consultation", value: n("in_consultation") },
    { label: "Completed", value: n("completed") },
    { label: "No-shows", value: n("no_show") },
  ];
  return (
    <dl className="mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-lg bg-rule shadow-hair sm:grid-cols-5">
      {cells.map((c) => (
        <div key={c.label} className="bg-raised px-4 py-3 last:col-span-2 sm:last:col-span-1">
          <Eyebrow>{c.label}</Eyebrow>
          <dd className="mt-1 font-display text-display-s font-medium text-ink tabular-nums">
            {q.isPending ? <Skeleton className="h-7 w-10" /> : c.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
