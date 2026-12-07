"use client";
import { Bed, CalendarCheck, Flask, Pill, Receipt } from "@phosphor-icons/react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/States";
import { rowEnter } from "@/components/motion/presets";
import { patients } from "@/lib/api/endpoints";
import type { TimelineEntry } from "@/lib/api/types";
import { formatDate, formatMoney, formatTime } from "@/lib/format";

const ICON: Record<TimelineEntry["kind"], ReactNode> = {
  appointment: <CalendarCheck size={16} aria-hidden />,
  prescription: <Pill size={16} aria-hidden />,
  lab_order: <Flask size={16} aria-hidden />,
  invoice: <Receipt size={16} aria-hidden />,
  admission: <Bed size={16} aria-hidden />,
};

type D = Record<string, unknown>;
const s = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));

function Detail({ e }: { e: TimelineEntry }) {
  const d = e.detail as D;
  if (e.kind === "appointment") {
    return (
      <p className="text-body text-ink-2">
        Token <span className="font-mono">{s(d.tokenNo)}</span>
        {d.chiefComplaint ? <> · {s(d.chiefComplaint)}</> : null}
        {d.diagnosis ? <> · <span className="text-ink">{s(d.diagnosis)}</span></> : null}
      </p>
    );
  }
  if (e.kind === "prescription") {
    const items = (d.items as D[] | undefined) ?? [];
    return (
      <ul className="text-body text-ink-2">
        {items.map((it, i) => (
          <li key={i}>
            {s(it.medicine)} · <span className="font-mono">{s(it.frequency)}</span> · {s(it.dose)} · {s(it.durationDays)} days
          </li>
        ))}
        {d.advice ? <li className="mt-1 italic">{s(d.advice)}</li> : null}
      </ul>
    );
  }
  if (e.kind === "lab_order") {
    const tests = (d.tests as D[] | undefined) ?? [];
    return (
      <ul className="text-body text-ink-2">
        {tests.map((t, i) => (
          <li key={i}>
            {s(t.name)}
            {t.result ? <> · <span className={t.isAbnormal ? "font-medium text-oxblood" : "text-ink"}>{s(t.result)} {s(t.unit)}</span>{t.isAbnormal ? " (abnormal)" : ""}</> : " · awaiting result"}
          </li>
        ))}
      </ul>
    );
  }
  if (e.kind === "invoice") {
    return (
      <p className="text-body text-ink-2">
        <span className="font-mono">{s(d.invoiceNo)}</span> · total <span className="font-mono text-ink">{formatMoney(s(d.total))}</span> · paid{" "}
        <span className="font-mono">{formatMoney(s(d.paid))}</span>
      </p>
    );
  }
  return (
    <p className="text-body text-ink-2">
      {s(d.wardName)} · bed <span className="font-mono">{s(d.bedCode)}</span>
      {d.dischargedAt ? <> · discharged {formatDate(s(d.dischargedAt))}</> : " · still admitted"}
    </p>
  );
}

function Entry({ e }: { e: TimelineEntry }) {
  const reduce = useReducedMotion();
  return (
    <motion.li
      variants={rowEnter}
      initial={reduce ? false : "hidden"}
      animate="show"
      className="relative grid grid-cols-[6.5rem_1fr] gap-4 py-3 first:pt-0"
    >
      {/* Dates hang in the register margin, left of the clay rule */}
      <div className="pr-3 text-right">
        <p className="text-table font-medium text-ink">{formatDate(e.at)}</p>
        <p className="font-mono text-caption text-ink-3">{formatTime(e.at)}</p>
      </div>
      <div className="relative border-l border-rule-strong pl-5">
        <span aria-hidden className="absolute top-0.5 -left-[9px] flex size-[17px] items-center justify-center rounded-sm bg-raised text-ink-2 shadow-hair">
          {ICON[e.kind]}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-body font-medium text-ink">{e.title}</p>
          {e.status && <StatusBadge status={e.status} />}
        </div>
        <Detail e={e} />
      </div>
    </motion.li>
  );
}

export function Timeline({ patientId }: { patientId: string }) {
  const q = useInfiniteQuery({
    queryKey: ["patients", patientId, "timeline"],
    queryFn: ({ pageParam }) => patients.timeline(patientId, pageParam, 15),
    initialPageParam: null as string | null,
    getNextPageParam: (l) => l.nextCursor,
  });
  if (q.isPending)
    return (
      <div className="flex flex-col gap-4" role="status" aria-label="Loading history">
        {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-10 w-full" />)}
      </div>
    );
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const items = q.data.pages.flatMap((p) => p.items);
  if (items.length === 0)
    return <EmptyState title="No history yet">Visits, prescriptions, lab results and invoices will appear here as they happen.</EmptyState>;
  return (
    <div>
      <ol className="flex flex-col">
        {items.map((e) => <Entry key={`${e.kind}-${e.id}`} e={e} />)}
      </ol>
      {q.hasNextPage && (
        <div className="mt-4 flex justify-center">
          <Button onClick={() => q.fetchNextPage()} loading={q.isFetchingNextPage}>Show older</Button>
        </div>
      )}
    </div>
  );
}
