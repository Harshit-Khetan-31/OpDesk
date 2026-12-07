"use client";
import { motion, useReducedMotion } from "motion/react";

export interface BarRow { key: string; label: string; sub?: string; value: number; valueLabel: string }

/** Horizontal bars growing from the baseline, 20 ms stagger (total capped at 300 ms). Series colour 1. */
export function Bars({ rows, label }: { rows: BarRow[]; label: string }) {
  const reduce = useReducedMotion();
  const max = Math.max(1, ...rows.map((r) => r.value));
  const step = Math.min(0.02, 0.3 / Math.max(rows.length, 1));
  return (
    <ul aria-label={label} className="flex flex-col gap-2.5">
      {rows.map((r, i) => (
        <li key={r.key} className="grid grid-cols-[minmax(0,10rem)_1fr_4.5rem] items-center gap-3">
          <span className="truncate text-body text-ink">{r.label}{r.sub && <span className="ml-1 text-caption text-ink-3">{r.sub}</span>}</span>
          <span className="h-3 rounded-sm bg-sunk">
            <motion.span
              className="block h-3 origin-left rounded-sm"
              style={{ background: "var(--chart-1)", width: `${(r.value / max) * 100}%` }}
              initial={reduce ? false : { scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ duration: 0.24, delay: i * step, ease: [0.2, 0, 0, 1] }}
            />
          </span>
          <span className="text-right font-mono text-caption text-ink-2 tabular-nums">{r.valueLabel}</span>
        </li>
      ))}
    </ul>
  );
}
