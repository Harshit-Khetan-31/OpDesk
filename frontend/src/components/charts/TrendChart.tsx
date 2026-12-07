"use client";
import { useReducedMotion } from "motion/react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatDayShort, formatMoney, formatMoneyCompact } from "@/lib/format";

export interface TrendPoint { date: string; value: number }

/** Two lines over the same days: this period (solid, series 1) and the previous period (dashed, quiet). */
export function TrendChart({ current, previous, height = 260, label }: { current: TrendPoint[]; previous?: TrendPoint[]; height?: number; label: string }) {
  const reduce = useReducedMotion();
  const data = current.map((p, i) => ({ date: p.date, now: p.value, before: previous?.[i]?.value ?? null, beforeDate: previous?.[i]?.date ?? null }));
  const every = Math.max(1, Math.ceil(data.length / 7));
  return (
    <div role="img" aria-label={label} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="2 4" />
          <XAxis dataKey="date" tickLine={false} axisLine={false} interval={every - 1} tick={{ fill: "var(--ink-3)", fontSize: 12 }} tickFormatter={(d: string) => formatDayShort(d).replace(/^\w+ /, "")} />
          <YAxis tickLine={false} axisLine={false} width={52} tick={{ fill: "var(--ink-3)", fontSize: 12 }} tickFormatter={(v: number) => formatMoneyCompact(v)} />
          <Tooltip
            cursor={{ stroke: "var(--rule-strong)" }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const row = payload[0]!.payload as { date: string; now: number; before: number | null; beforeDate: string | null };
              return (
                <div className="rounded-sm bg-ink px-3 py-2 text-caption text-paper">
                  <p className="font-medium">{formatDayShort(row.date)}</p>
                  <p className="font-mono">{formatMoney(String(row.now))}</p>
                  {row.before != null && <p className="font-mono opacity-70">Before: {formatMoney(String(row.before))}</p>}
                </div>
              );
            }}
          />
          {previous && <Line type="monotone" dataKey="before" stroke="var(--ink-3)" strokeWidth={1.5} strokeDasharray="4 4" dot={false} isAnimationActive={!reduce} animationDuration={400} />}
          <Line type="monotone" dataKey="now" stroke="var(--chart-1)" strokeWidth={2} dot={false} isAnimationActive={!reduce} animationDuration={400} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
