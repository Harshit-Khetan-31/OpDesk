"use client";
import { motion, useReducedMotion } from "motion/react";
import { Ticket } from "@/components/brand/Ticket";
import { tSlow } from "@/components/motion/presets";

const ROWS = [
  { t: 12, name: "Rahul Deshpande", time: "10:10 am", state: "Completed", tone: "text-moss" },
  { t: 13, name: "Meera Iyer", time: "10:20 am", state: "Completed", tone: "text-moss" },
  { t: 14, name: "Ananya Kulkarni", time: "10:30 am", state: "In consultation", tone: "text-clay-deep" },
  { t: 15, name: "Sanjay Patil", time: "10:40 am", state: "Checked in", tone: "text-saffron-text" },
  { t: 16, name: "Farida Sheikh", time: "10:50 am", state: "Booked", tone: "text-tide" },
];

/** A page of the register, as the reception desk sees it. Illustrative data, marked as a specimen. */
export function Specimen() {
  const reduce = useReducedMotion();
  return (
    <figure aria-label="Specimen register page" className="relative">
      <div className="register-grid relative overflow-hidden rounded-lg bg-raised shadow-hair">
        <div className="flex items-center justify-between border-b border-rule bg-sunk px-5 py-2.5">
          <span className="font-mono text-caption tracking-[0.12em] text-ink-2">REGISTER · MON 8 DEC</span>
          <span className="font-mono text-caption tracking-[0.12em] text-ink-3">SPECIMEN</span>
        </div>
        <div className="relative px-5 pt-4 pb-6">
          <span aria-hidden className="absolute top-0 bottom-0 left-12 w-px bg-clay" />
          <p className="font-display text-title font-medium text-ink">Dr. Kavya Mehta · Room 2</p>
          <ul className="mt-3">
            {ROWS.map((r) => (
              <li key={r.t} className="grid grid-cols-[2.25rem_1fr_auto] items-center gap-x-6 border-b border-rule py-2 pl-0 last:border-0">
                <span className="font-display text-title font-semibold text-ink tabular-nums">{r.t}</span>
                <span className="pl-3">
                  <span className="block text-body font-medium text-ink">{r.name}</span>
                  <span className="block font-mono text-caption text-ink-3">{r.time}</span>
                </span>
                <span className={`text-caption font-medium ${r.tone}`}>{r.state}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <motion.div
        initial={{ opacity: 0, scale: 1.08, rotate: -9 }} // same on server and client; reduced motion → instant
        animate={{ opacity: 1, scale: 1, rotate: -6 }}
        transition={reduce ? { duration: 0 } : { ...tSlow, delay: 0.5 }}
        className="absolute -right-3 -bottom-6 hidden rounded-sm border-2 border-oxblood px-3 py-1 text-oxblood sm:block"
        aria-hidden
      >
        <span className="block font-display text-title font-semibold tracking-[0.14em]">CALLED IN</span>
        <span className="block text-center font-mono text-caption tracking-[0.1em]">TOKEN 14 · 10:42</span>
      </motion.div>
      <Ticket token={15} caption="Next" size="md" className="absolute -bottom-8 -left-8 hidden rotate-[-3deg] lg:inline-flex" />
    </figure>
  );
}
