"use client";
import { CaretLeft, CaretRight } from "@phosphor-icons/react";
import Link from "next/link";
import { useState } from "react";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Field";
import { EmptyState, ErrorState, SkeletonRows } from "@/components/ui/States";
import { Table, Td, Th, Tr } from "@/components/ui/Table";
import { useQuery } from "@tanstack/react-query";
import { useSession } from "@/features/auth/useSession";
import { doctors } from "@/lib/api/endpoints";
import type { AppointmentStatus } from "@/lib/api/types";
import { addDays, formatDayShort, formatTime, humanize, todayIn } from "@/lib/format";
import { RowActions } from "./RowActions";
import { useQueueStream } from "./useQueueStream";
import { useDay } from "./hooks";

const STATUSES: AppointmentStatus[] = ["booked", "checked_in", "in_consultation", "completed", "cancelled", "no_show"];

export function DayTable({ tz }: { tz?: string }) {
  const today = todayIn(tz);
  useQueueStream();
  const [date, setDate] = useState(today);
  const { data: session } = useSession();
  // A doctor starts on its own visits (the only ones it can act on); "All doctors" stays available for reading.
  // null = not chosen yet, so the default follows the session once it has loaded.
  const [picked, setDoctorId] = useState<string | null>(null);
  const doctorId = picked ?? (session?.user.role === "doctor" ? session.user.id : "");
  const [status, setStatus] = useState<AppointmentStatus | "">("");
  const docs = useQuery({ queryKey: ["doctors"], queryFn: () => doctors.list(), select: (d) => d.items });
  const q = useDay(date, { doctorId: doctorId || undefined, status: status ? [status] : undefined, live: date === today });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex items-center gap-1">
          <Button variant="secondary" size="sm" aria-label="Previous day" onClick={() => setDate(addDays(date, -1))}><CaretLeft size={16} /></Button>
          <label className="sr-only" htmlFor="day">Date</label>
          <Input id="day" type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="h-8 w-40" />
          <Button variant="secondary" size="sm" aria-label="Next day" onClick={() => setDate(addDays(date, 1))}><CaretRight size={16} /></Button>
          {date !== today && <Button variant="ghost" size="sm" onClick={() => setDate(today)}>Today</Button>}
        </div>
        <label className="sr-only" htmlFor="doc-f">Doctor</label>
        <Select id="doc-f" value={doctorId} onChange={(e) => setDoctorId(e.target.value)} className="h-8 w-56">
          <option value="">All doctors</option>
          {docs.data?.map((d) => <option key={d.id} value={d.id}>{d.fullName}</option>)}
        </Select>
        <label className="sr-only" htmlFor="st-f">Status</label>
        <Select id="st-f" value={status} onChange={(e) => setStatus(e.target.value as AppointmentStatus | "")} className="h-8 w-44">
          <option value="">Any status</option>
          {STATUSES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
        </Select>
        <p className="ml-auto text-body text-ink-2">{formatDayShort(date)}{q.data ? ` · ${q.data.length} visit${q.data.length === 1 ? "" : "s"}` : ""}</p>
      </div>

      {q.isPending ? (
        <div className="rounded-lg bg-raised shadow-hair"><SkeletonRows rows={8} cols={6} /></div>
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.length === 0 ? (
        <div className="rounded-lg bg-raised shadow-hair">
          <EmptyState title="Nothing on the register for this day">Try another date or clear the filters.</EmptyState>
        </div>
      ) : (
        <Table aria-label="Appointments">
          <thead>
            <tr>
              <Th className="w-16 text-right">Token</Th>
              <Th className="w-24">Time</Th>
              <Th>Patient</Th>
              <Th className="hidden md:table-cell">Doctor</Th>
              <Th className="hidden lg:table-cell">Reason</Th>
              <Th className="w-36">Status</Th>
              <Th className="text-right">Action</Th>
            </tr>
          </thead>
          <tbody>
            {q.data.map((a) => (
              <Tr key={a.id}>
                <Td className="text-right font-display text-title font-semibold tabular-nums">{a.tokenNo}</Td>
                <Td className="font-mono text-ink-2">{formatTime(a.slotStart)}</Td>
                <Td>
                  <Link href={`/app/patients/${a.patient.id}`} className="font-medium hover:underline underline-offset-4">{a.patient.fullName}</Link>
                  <span className="ml-2 font-mono text-caption text-ink-3">{a.patient.mrn}</span>
                </Td>
                <Td className="hidden text-ink-2 md:table-cell">{a.doctor.fullName}</Td>
                <Td className="hidden max-w-60 truncate text-ink-2 lg:table-cell">{a.reason ?? "—"}</Td>
                <Td><StatusBadge status={a.status} /></Td>
                <Td><RowActions a={a} /></Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
