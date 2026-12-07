"use client";
import { MagnifyingGlass } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Ticket } from "@/components/brand/Ticket";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/States";
import { usePatientSearch } from "@/features/patients/PatientSearch";
import { isApiError } from "@/lib/api/client";
import { appointments, doctors, patients } from "@/lib/api/endpoints";
import type { Appointment, BookingSource, Slot } from "@/lib/api/types";
import { addDays, ageFrom, formatDate, formatDayShort, formatMoney, formatTime, todayIn } from "@/lib/format";
import { useDebounced } from "@/lib/useDebounced";
import { cn } from "@/lib/cn";

function PatientPicker({ value, onPick }: { value: string | null; onPick: (id: string | null) => void }) {
  const [text, setText] = useState("");
  const q = useDebounced(text.trim(), 250);
  const sel = useQuery({ queryKey: ["patients", value], queryFn: () => patients.get(value!), enabled: !!value });
  const res = usePatientSearch(q, 6);
  if (value) {
    return (
      <div id="bk-patient-chosen" tabIndex={-1} className="flex items-center justify-between gap-3 rounded-sm bg-sunk px-3 py-2">
        {sel.data ? (
          <p className="text-body"><span className="font-medium text-ink">{sel.data.fullName}</span>{" "}
            <span className="font-mono text-ink-2">{sel.data.mrn}</span>{" "}
            <span className="text-ink-2">· {ageFrom(sel.data.dateOfBirth)} yrs</span></p>
        ) : <Skeleton className="h-5 w-56" />}
        <Button size="sm" variant="ghost" onClick={() => onPick(null)}>Change</Button>
      </div>
    );
  }
  const rows = res.data?.pages[0]?.items ?? [];
  return (
    <div>
      <div className="relative">
        <MagnifyingGlass size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3" aria-hidden />
        <Input id="bk-patient" value={text} onChange={(e) => setText(e.target.value)} placeholder="Name, MRN or mobile" className="pl-9" autoComplete="off" />
      </div>
      {q.length >= 2 && (
        <ul className="mt-2 divide-y divide-rule rounded-sm border border-rule bg-raised">
          {res.isPending && <li className="px-3 py-2"><Skeleton className="w-48" /></li>}
          {rows.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => onPick(p.id)} className="flex w-full items-center justify-between px-3 py-2 text-left text-body hover:bg-sunk">
                <span><span className="font-medium text-ink">{p.fullName}</span> <span className="text-ink-2">· {ageFrom(p.dateOfBirth)} yrs</span></span>
                <span className="font-mono text-caption text-ink-2">{p.mrn}</span>
              </button>
            </li>
          ))}
          {!res.isPending && rows.length === 0 && (
            <li className="px-3 py-3 text-body text-ink-2">No match. <Link href="/app/patients/new" className="font-medium text-tide hover:underline underline-offset-4">Register a new patient</Link></li>
          )}
        </ul>
      )}
    </div>
  );
}

function SlotGrid({ slots, value, onPick }: { slots: Slot[]; value: string | null; onPick: (s: string) => void }) {
  // Fixed when the grid mounts: slots that have started stay disabled; the list refetches on every change anyway.
  const [now] = useState(() => Date.now());
  const hour = (iso: string) => Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }).format(new Date(iso)));
  const groups = [
    { label: "Morning", items: slots.filter((s) => hour(s.start) < 12) },
    { label: "Afternoon", items: slots.filter((s) => hour(s.start) >= 12 && hour(s.start) < 17) },
    { label: "Evening", items: slots.filter((s) => hour(s.start) >= 17) },
  ].filter((g) => g.items.length);
  return (
    <div className="flex flex-col gap-4">
      {groups.map((g) => (
        <div key={g.label}>
          <p className="mb-2 text-caption font-medium tracking-[0.1em] text-ink-3 uppercase">{g.label}</p>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
            {g.items.map((s) => {
              const ok = s.available && new Date(s.start).getTime() > now;
              const on = value === s.start;
              return (
                <button
                  key={s.start}
                  type="button"
                  disabled={!ok}
                  aria-label={ok ? formatTime(s.start) : `${formatTime(s.start)}, not available`}
                  aria-pressed={on}
                  onClick={() => onPick(s.start)}
                  className={cn(
                    "h-9 rounded-sm border font-mono text-body tabular-nums transition-colors duration-(--duration-fast)",
                    on ? "border-clay bg-clay text-on-clay" : ok ? "border-rule bg-raised text-ink hover:border-rule-strong" : "border-transparent bg-sunk text-ink-2 line-through",
                  )}
                >
                  {formatTime(s.start)}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

export function BookingFlow({ tz }: { tz?: string }) {
  const params = useSearchParams();
  const qc = useQueryClient();
  const today = todayIn(tz);
  const [patientId, setPatientId] = useState<string | null>(params.get("patientId"));
  const [doctorId, setDoctorId] = useState("");
  const [date, setDate] = useState(today);
  const [slot, setSlot] = useState<string | null>(null);
  const [source, setSource] = useState<BookingSource>("phone");
  const [reason, setReason] = useState("");
  const [done, setDone] = useState<Appointment | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);

  const docs = useQuery({ queryKey: ["doctors"], queryFn: () => doctors.list(), select: (d) => d.items.filter((x) => x.isActive) });
  const slots = useQuery({
    queryKey: ["slots", doctorId, date],
    queryFn: () => doctors.slots(doctorId, date),
    enabled: !!doctorId,
  });
  const doc = docs.data?.find((d) => d.id === doctorId);

  const book = useMutation({
    mutationFn: () => appointments.book({ patientId: patientId!, doctorId, slotStart: slot!, source, ...(reason.trim() ? { reason: reason.trim() } : {}) }),
    onSuccess: (a) => {
      setDone(a);
      qc.invalidateQueries({ queryKey: ["appointments"] });
      qc.invalidateQueries({ queryKey: ["slots"] });
      toast.success(`Booked · Token ${a.tokenNo}`);
    },
    onError: (e) => {
      if (isApiError(e, "slot_taken")) {
        setConflict("That slot was just taken. Pick another time.");
        setSlot(null);
        qc.invalidateQueries({ queryKey: ["slots"] });
      } else setConflict(e instanceof Error ? e.message : "Couldn't book the visit.");
    },
  });

  if (done) {
    return (
      <Card className="mx-auto max-w-lg text-center">
        <h2 className="font-display text-display-s font-medium text-ink">Booked</h2>
        <div className="my-5 flex justify-center"><Ticket token={done.tokenNo} meta={`${done.doctor.fullName} · ${done.doctor.room ?? "Room not set"}`} /></div>
        <p className="text-body text-ink-2">{done.patient.fullName} · {formatDate(done.visitDate)} at {formatTime(done.slotStart)}</p>
        <div className="mt-6 flex justify-center gap-2">
          <ButtonLink href="/app/appointments">View appointments</ButtonLink>
          <Button variant="primary" onClick={() => { setDone(null); setSlot(null); setReason(""); setPatientId(null); }}>Book another</Button>
        </div>
      </Card>
    );
  }

  return (
    <div className="grid max-w-5xl gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="flex flex-col gap-6">
        <Card>
          <h2 className="mb-3 text-title font-medium text-ink"><span className="mr-2 font-mono text-ink-3">1</span>Patient</h2>
          <Field label="Find the patient" htmlFor={patientId ? "bk-patient-chosen" : "bk-patient"}><PatientPicker value={patientId} onPick={setPatientId} /></Field>
        </Card>
        <Card>
          <h2 className="mb-3 text-title font-medium text-ink"><span className="mr-2 font-mono text-ink-3">2</span>Doctor and day</h2>
          <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
            <Field label="Doctor" htmlFor="bk-doc">
              <Select id="bk-doc" value={doctorId} onChange={(e) => { setDoctorId(e.target.value); setSlot(null); setConflict(null); }}>
                <option value="">Choose a doctor…</option>
                {docs.data?.map((d) => <option key={d.id} value={d.id}>{d.fullName} · {d.departmentName}</option>)}
              </Select>
            </Field>
            <Field label="Date" htmlFor="bk-date">
              <div className="flex items-center gap-1">
                <Input id="bk-date" type="date" min={today} value={date} onChange={(e) => { if (e.target.value) { setDate(e.target.value); setSlot(null); } }} className="w-40" />
                <Button size="sm" variant="ghost" onClick={() => { setDate(addDays(date, 1)); setSlot(null); }}>Next day</Button>
              </div>
            </Field>
          </div>
        </Card>
        <Card>
          <h2 className="mb-3 text-title font-medium text-ink"><span className="mr-2 font-mono text-ink-3">3</span>Time{doc ? ` · ${formatDayShort(date)}` : ""}</h2>
          {!doctorId ? (
            <p className="text-body text-ink-3">Choose a doctor to see free times.</p>
          ) : slots.isPending ? (
            <div className="grid grid-cols-4 gap-2 md:grid-cols-6" role="status" aria-label="Loading times">{Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="h-9" />)}</div>
          ) : slots.isError ? (
            <ErrorState error={slots.error} onRetry={() => slots.refetch()} className="py-6" />
          ) : slots.data.onLeave ? (
            <EmptyState title={`${doc?.fullName ?? "The doctor"} is on leave`} className="py-8">There are no visits on {formatDayShort(date)}. Pick another date.</EmptyState>
          ) : slots.data.slots.length === 0 ? (
            <EmptyState title="No sessions on this day" className="py-8">This doctor does not see patients on {formatDayShort(date)}. Try another date.</EmptyState>
          ) : (
            <SlotGrid slots={slots.data.slots} value={slot} onPick={(s) => { setSlot(s); setConflict(null); }} />
          )}
          {conflict && <p role="alert" className="mt-4 rounded-sm bg-oxblood-wash px-3 py-2 text-body text-oxblood">{conflict}</p>}
        </Card>
      </div>

      <aside className="lg:sticky lg:top-6 lg:self-start">
        <Card className="flex flex-col gap-4">
          <h2 className="text-title font-medium text-ink">Visit</h2>
          <Field label="How was it booked?" htmlFor="bk-source">
            <Select id="bk-source" value={source} onChange={(e) => setSource(e.target.value as BookingSource)}>
              <option value="phone">Phone call</option>
              <option value="walk_in">Walk-in</option>
            </Select>
          </Field>
          <Field label="Reason" htmlFor="bk-reason" optional>
            <Textarea id="bk-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="Fever for 3 days" />
          </Field>
          <dl className="grid grid-cols-[4rem_1fr] gap-y-1 border-t border-rule pt-3 text-body">
            <dt className="text-ink-3">Doctor</dt><dd className="text-ink">{doc?.fullName ?? "—"}</dd>
            <dt className="text-ink-3">Fee</dt><dd className="font-mono text-ink">{doc ? formatMoney(doc.consultationFee) : "—"}</dd>
            <dt className="text-ink-3">When</dt><dd className="text-ink">{slot ? `${formatDayShort(date)}, ${formatTime(slot)}` : "—"}</dd>
          </dl>
          <Button variant="primary" size="lg" loading={book.isPending} disabled={!patientId || !doctorId || !slot} onClick={() => { setConflict(null); book.mutate(); }}>
            Book appointment
          </Button>
        </Card>
      </aside>
    </div>
  );
}
