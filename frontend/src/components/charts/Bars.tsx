"use client";
import { motion, useReducedMotion } from "motion/react";
import { EASE_OUT, DUR } from "@/components/motion/presets";

export interface BarRow { key: string; label: string; sub?: string; value: number; valueLabel: string }

/** Horizontal bars growing from the baseline, 20 ms stagger (total capped at 300 ms). Series colour 1. */
export function Bars({ rows, label }: { rows: BarRow[]; label: string }) {
  const reduce = useReducedMotion();
  const max = Math.max(1, ...rows.map((r) => r.value));
  const step = Math.min(0.02, 0.3 / Math.max(rows.length, 1));
  return (
    <ul aria-label={label} className="flex flex-col gap-2.5">
      {rows.map((r, i) => (
        <li key={r.key} className="grid grid-cols-[minmax(0,14rem)_1fr_auto] items-center gap-3">
          <span className="truncate text-body text-ink" title={r.sub ? `${r.label} · ${r.sub}` : r.label}>{r.label}</span>
          <span className="h-3 rounded-sm bg-sunk">
            <motion.span
              className="block h-3 origin-left rounded-sm"
              style={{ background: "var(--chart-1)", width: `${(r.value / max) * 100}%` }}
              initial={reduce ? false : { scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ duration: DUR.base, delay: i * step, ease: EASE_OUT }}
            />
          </span>
          <span className="text-right font-mono text-caption whitespace-nowrap text-ink-2 tabular-nums">{r.valueLabel}</span>
        </li>
      ))}
    </ul>
  );
}
