"use client";
import { motion, AnimatePresence, LayoutGroup, useReducedMotion } from "motion/react";
import Link from "next/link";
import { Ticket } from "@/components/brand/Ticket";
import { StatusBadge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/States";
import { tBase } from "@/components/motion/presets";
import { canActOn, useSession } from "@/features/auth/useSession";
import type { Appointment } from "@/lib/api/types";
import { formatTime } from "@/lib/format";
import { RowActions } from "./RowActions";
import { useCallNext, useDay } from "./hooks";

interface Lane { doctorId: string; name: string; room: string | null; items: Appointment[] }

function lanes(items: Appointment[]): Lane[] {
  const m = new Map<string, Lane>();
  for (const a of items) {
    const l = m.get(a.doctor.id) ?? { doctorId: a.doctor.id, name: a.doctor.fullName, room: a.doctor.room, items: [] };
    l.items.push(a);
    m.set(a.doctor.id, l);
  }
  return [...m.values()];
}

function LaneCard({ lane }: { lane: Lane }) {
  const reduce = useReducedMotion();
  const { data: session } = useSession();
  const canAct = canActOn(session, lane.doctorId);
  const callNext = useCallNext();
  const serving = lane.items.find((a) => a.status === "in_consultation");
  const waiting = lane.items.filter((a) => a.status === "checked_in").sort((a, b) => a.tokenNo - b.tokenNo);
  const upcoming = lane.items.filter((a) => a.status === "booked");
  const done = lane.items.filter((a) => a.status === "completed").length;

  return (
    <Card className="flex flex-col gap-4">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-title font-medium text-ink">{lane.name}</h3>
          <p className="text-body text-ink-2">{lane.room ?? "Room not set"}</p>
        </div>
        <p className="text-right text-caption text-ink-3">
          {waiting.length} waiting · {done} done
          <br />
          {lane.items.length} on the register
        </p>
      </header>

      <div className="flex items-center gap-4">
        {serving ? (
          <>
            <Ticket token={serving.tokenNo} caption="Now serving" size="md" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-lead font-medium text-ink">{serving.patient.fullName}</p>
              <p className="font-mono text-caption text-ink-2">{serving.patient.mrn}</p>
              <div className="mt-2"><RowActions a={serving} /></div>
            </div>
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <p className="rounded-sm bg-sunk px-3 py-2 text-body text-ink-2">
              Nobody in consultation.{waiting[0] ? ` Next: token ${waiting[0].tokenNo}.` : ""}
            </p>
            {waiting[0] && canAct && (
              <Button size="sm" loading={callNext.isPending} onClick={() => callNext.mutate(lane.doctorId)}>
                Call next
              </Button>
            )}
          </div>
        )}
      </div>

      <LayoutGroup>
        <ul className="divide-y divide-rule border-t border-rule">
          <AnimatePresence initial={false}>
            {[...waiting, ...upcoming].map((a) => (
              <motion.li
                key={a.id}
                layout={!reduce}
                initial={reduce ? false : { opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduce ? undefined : { opacity: 0 }}
                transition={tBase}
                className="flex items-center gap-3 py-2"
              >
                <span className="w-8 font-display text-title font-semibold text-ink tabular-nums">{a.tokenNo}</span>
                <div className="min-w-0 flex-1">
                  <Link href={`/app/patients/${a.patient.id}`} className="block truncate text-body font-medium text-ink hover:underline underline-offset-4">
                    {a.patient.fullName}
                  </Link>
                  <p className="text-caption text-ink-3">
                    {formatTime(a.slotStart)}{a.reason ? ` · ${a.reason}` : ""}
                  </p>
                </div>
                <StatusBadge status={a.status} className="hidden sm:inline-flex" />
                <RowActions a={a} only="primary" />
              </motion.li>
            ))}
          </AnimatePresence>
          {waiting.length + upcoming.length === 0 && (
            <li className="py-3 text-body text-ink-3">No one left to see.</li>
          )}
        </ul>
      </LayoutGroup>
    </Card>
  );
}

export function QueueLanes({ date }: { date: string }) {
  const q = useDay(date, { live: true });
  const { data: session } = useSession();
  const myId = session?.user.role === "doctor" ? session.user.id : null;
  if (q.isPending)
    return (
      <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3" role="status" aria-label="Loading the queue">
        {Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-72 w-full" />)}
      </div>
    );
  if (q.isError) return <ErrorState title="Couldn't load today's visits" error={q.error} onRetry={() => q.refetch()} />;
  // Hide cancelled and no-shows from the lanes; the day list shows them.
  const live = q.data.filter((a) => a.status !== "cancelled" && a.status !== "no_show");
  if (live.length === 0)
    return (
      <div className="rounded-lg bg-raised shadow-hair">
        <EmptyState title="No visits today" action={<ButtonLink href="/app/book" size="sm">Book a visit</ButtonLink>}>Appointments booked for today appear here as tokens, in order.</EmptyState>
      </div>
    );
  return (
    <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
      {/* a doctor's own lane comes first; the other lanes are for reading only */}
      {lanes(live)
        .sort((x, y) => Number(y.doctorId === myId) - Number(x.doctorId === myId))
        .map((l) => <LaneCard key={l.doctorId} lane={l} />)}
    </div>
  );
}
