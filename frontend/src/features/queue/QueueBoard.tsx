"use client";
// TV queue board (design skill §4.1, §9): full screen, Night shift by default, one "Now serving" ticket per
// doctor, the next 5 tokens, a clock, and a polite aria-live announcement when a token is called.
// Data: GET /queue/today, refreshed by the live stream (useQueueStream invalidates ["queue"]).
// Privacy: a waiting-room screen shows token numbers and a short name ("Meera I."), never a full name.
import { ArrowsOut, ArrowLeft } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { LogoMark } from "@/components/brand/Seal";
import { Ticket } from "@/components/brand/Ticket";
import { rowEnter, tBase } from "@/components/motion/presets";
import { ErrorState, Skeleton } from "@/components/ui/States";
import { useSession } from "@/features/auth/useSession";
import { StreamBadge } from "@/features/appointments/StreamBadge";
import { useQueueStream } from "@/features/appointments/useQueueStream";
import { queue } from "@/lib/api/endpoints";
import type { QueueDoctor } from "@/lib/api/types";
import { formatDate, formatTime, todayIn } from "@/lib/format";

const NEXT_COUNT = 5;

/** "Meera Iyer" → "Meera I."; a single name stays as it is. */
export function shortName(full: string): string {
  const parts = full.trim().split(/\s+/);
  if (parts.length < 2) return parts[0] ?? "";
  return `${parts[0]} ${parts.at(-1)!.charAt(0)}.`;
}

// The clock ticks every 10 s; the server render has no time (0), so there is no hydration mismatch.
const subscribeTick = (cb: () => void) => {
  const t = setInterval(cb, 10_000);
  return () => clearInterval(t);
};
const tick = () => Math.floor(Date.now() / 10_000);
const noTick = () => 0;

function useClock(tz: string) {
  const t = useSyncExternalStore(subscribeTick, tick, noTick);
  if (!t) return "";
  return new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: tz })
    .format(new Date(t * 10_000))
    .replace("AM", "am")
    .replace("PM", "pm");
}

/** Announces each newly called token once ("Token 14, Dr. Mehta, Room 2"). The first load announces nothing. */
function useAnnouncement(doctors: QueueDoctor[] | undefined): string {
  const seen = useRef<Map<string, string> | null>(null);
  const [text, setText] = useState("");
  useEffect(() => {
    if (!doctors) return;
    const next = new Map(doctors.map((d) => [d.doctorId, d.nowServing?.appointmentId ?? ""]));
    if (seen.current) {
      const called = doctors.filter((d) => d.nowServing && seen.current!.get(d.doctorId) !== d.nowServing.appointmentId);
      if (called.length) {
        setText(called.map((d) => `Token ${d.nowServing!.tokenNo}, ${d.name}${d.room ? `, ${d.room}` : ""}`).join(". "));
      }
    }
    seen.current = next;
  }, [doctors]);
  return text;
}

export function QueueBoard() {
  const { data: s } = useSession();
  const tz = s?.clinic.timezone ?? "Asia/Kolkata";
  const stream = useQueueStream();
  const clock = useClock(tz);
  const q = useQuery({
    queryKey: ["queue", "today"],
    queryFn: () => queue.today(),
    select: (d) => d.doctors,
    refetchInterval: 30_000, // safety net; the stream does the instant updates
    placeholderData: (prev) => prev,
  });
  const announcement = useAnnouncement(q.data);
  // Doctors with nothing today stay off the screen.
  const doctors = (q.data ?? []).filter((d) => d.nowServing || d.waiting.length > 0 || d.bookedCount > 0);

  const [full, setFull] = useState(false);
  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  const cols = doctors.length >= 3 ? "lg:grid-cols-3" : doctors.length === 2 ? "lg:grid-cols-2" : "";
  // A failed refresh keeps the last board on the TV (a blank error screen helps nobody in the waiting room).
  const stale = q.isError && !!q.data;

  return (
    <div className="dark min-h-dvh bg-paper text-ink">
      <main className="mx-auto flex min-h-dvh max-w-[1920px] flex-col px-6 py-6">
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-4">
          <div>
            <p className="flex items-center gap-2 text-lead text-ink-2"><LogoMark className="size-6 text-ink" />{s?.clinic.name ??" "}</p>
            <h1 className="text-title font-semibold">Now serving</h1>
          </div>
          <div className="flex items-end gap-6">
            {stale ? (
              <span role="status" className="text-lead text-ink-2">Last updated {formatTime(new Date(q.dataUpdatedAt), tz)} · reconnecting</span>
            ) : (
              <StreamBadge state={stream} />
            )}
            <div className="text-right">
              <p className="font-display text-display-m leading-tight font-semibold tabular-nums" aria-label={`Time ${clock}`}>{clock || " "}</p>
              <p className="text-lead text-ink-2">{formatDate(todayIn(tz))}</p>
            </div>
          </div>
        </header>

        <p aria-live="polite" role="status" className="sr-only">{announcement}</p>

        <div className="flex flex-1 flex-col py-6">
          {q.isPending ? (
            <div className="grid flex-1 auto-rows-fr gap-px bg-rule lg:grid-cols-3" aria-busy="true">
              {Array.from({ length: 3 }, (_, i) => (
                <div key={i} className="flex flex-col items-center gap-6 bg-paper px-8 py-6">
                  <Skeleton className="h-6 w-48 self-start" />
                  <Skeleton className="h-44 w-56 rounded-sm" />
                  <div className="flex gap-4 self-start">{Array.from({ length: 5 }, (_, j) => <Skeleton key={j} className="h-8 w-16" />)}</div>
                </div>
              ))}
            </div>
          ) : q.isError && !q.data ? (
            <ErrorState error={q.error} onRetry={() => q.refetch()} title="Couldn't load the queue" className="flex-1 justify-center" />
          ) : doctors.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
              <svg aria-hidden width="72" height="48" viewBox="0 0 72 48" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-ink-3">
                <rect x="6" y="8" width="60" height="32" rx="3" />
                <path d="M24 46h24M36 40v6M20 24h10M36 24h16" strokeLinecap="round" />
              </svg>
              <p className="text-title font-semibold">No visits today.</p>
              <p className="text-lead text-ink-2">Tokens appear here as soon as patients check in.</p>
            </div>
          ) : (
            <LayoutGroup>
              <ul className={`grid flex-1 auto-rows-fr gap-px bg-rule ${cols}`}>
                {doctors.map((d) => <DoctorPanel key={d.doctorId} d={d} />)}
              </ul>
            </LayoutGroup>
          )}
        </div>

        {!full && (
          <footer className="flex items-center justify-between gap-4 border-t border-rule pt-3 text-lead text-ink-2">
            <Link href="/app" className="inline-flex items-center gap-1.5 rounded-sm px-1 hover:text-ink focus-visible:text-ink">
              <ArrowLeft size={18} aria-hidden /> Back to Today
            </Link>
            <button
              type="button"
              onClick={() => document.documentElement.requestFullscreen?.().catch(() => undefined)}
              className="inline-flex items-center gap-1.5 rounded-sm px-1 hover:text-ink focus-visible:text-ink"
            >
              <ArrowsOut size={18} aria-hidden /> Full screen
            </button>
          </footer>
        )}
      </main>
    </div>
  );
}

function DoctorPanel({ d }: { d: QueueDoctor }) {
  const reduce = useReducedMotion();
  const next = d.waiting.slice(0, NEXT_COUNT);
  const more = d.waiting.length - next.length;
  return (
    <li className="flex flex-col bg-paper px-8 py-6">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="truncate text-title font-semibold">{d.name}</h2>
        {d.room && <span className="shrink-0 text-title text-ink-2">{d.room}</span>}
      </div>

      <div className="flex flex-1 items-center justify-center py-8">
        <AnimatePresence mode="popLayout" initial={false}>
          {d.nowServing ? (
            <motion.div
              key={d.nowServing.appointmentId}
              layoutId={reduce ? undefined : `tok-${d.nowServing.appointmentId}`}
              initial={reduce ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={reduce ? undefined : { opacity: 0 }}
              transition={tBase}
            >
              <Ticket token={d.nowServing.tokenNo} meta={shortName(d.nowServing.patientName)} size="xl" tone="current" />
            </motion.div>
          ) : (
            <motion.p key="idle" className="text-title text-ink-2" initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={tBase}>
              {d.waiting.length ? "Calling the next patient shortly" : "No one waiting"}
            </motion.p>
          )}
        </AnimatePresence>
      </div>

      <div className="border-t border-rule pt-4">
        <p className="text-lead text-ink-2">Next</p>
        {next.length === 0 ? (
          <p className="mt-2 text-title text-ink-2">—</p>
        ) : (
          <ol className="mt-2 flex flex-wrap gap-x-8 gap-y-3">
            <AnimatePresence initial={false}>
              {next.map((w) => (
                <motion.li
                  key={w.appointmentId}
                  layoutId={reduce ? undefined : `tok-${w.appointmentId}`}
                  layout={!reduce}
                  variants={reduce ? undefined : rowEnter}
                  initial={reduce ? false : "hidden"}
                  animate="show"
                  exit={reduce ? undefined : { opacity: 0 }}
                  transition={tBase}
                  className="flex items-baseline gap-2"
                >
                  <span className="font-display text-display-m leading-none font-semibold tabular-nums">{w.tokenNo}</span>
                  <span className="text-title text-ink-2">{shortName(w.patientName)}</span>
                </motion.li>
              ))}
            </AnimatePresence>
          </ol>
        )}
        {more > 0 && <p className="mt-3 text-lead text-ink-2">and {more} more waiting</p>}
      </div>
    </li>
  );
}
