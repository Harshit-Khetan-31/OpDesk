"use client";
import { DownloadSimple } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Bars } from "@/components/charts/Bars";
import { Heatmap } from "@/components/charts/Heatmap";
import { TrendChart } from "@/components/charts/TrendChart";
import { CountUp } from "@/components/motion/CountUp";
import { Card, CardHeader, Eyebrow } from "@/components/ui/Card";
import { Select } from "@/components/ui/Field";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/States";
import { Table, Td, Th, Tr } from "@/components/ui/Table";
import { useSession } from "@/features/auth/useSession";
import { analytics, doctors } from "@/lib/api/endpoints";
import { cn } from "@/lib/cn";
import { addDays, formatMoney, formatMoneyCompact, formatPercent, todayIn } from "@/lib/format";

const RANGES = [{ days: 7, label: "7 days" }, { days: 30, label: "30 days" }, { days: 90, label: "90 days" }, { days: 365, label: "12 months" }];

function Delta({ now, before, invert, unit = "", fmt }: { now: number | null; before: number | null; invert?: boolean; unit?: string; fmt?: (n: number) => string }) {
  if (now == null || before == null) return <span className="text-caption text-ink-3">no earlier period</span>;
  const d = now - before;
  if (Math.abs(d) < 0.05) return <span className="text-caption text-ink-3">same as before</span>;
  const good = invert ? d < 0 : d > 0;
  return <span className={cn("text-caption", good ? "text-moss" : "text-oxblood")}>{d > 0 ? "▲" : "▼"} {fmt ? fmt(Math.abs(d)) : Math.abs(Math.round(d * 10) / 10)}{unit} vs previous period</span>;
}

function Panel<T>({ title, sub, q, children, action }: { title: string; sub?: string; q: { isPending: boolean; isError: boolean; error: unknown; refetch: () => void; data: T | undefined }; children: (d: T) => React.ReactNode; action?: React.ReactNode }) {
  return (
    <Card className="min-w-0">
      <CardHeader title={title} sub={sub} action={action} />
      {q.isPending ? <Skeleton className="h-40 w-full" /> : q.isError ? <ErrorState title={`Couldn't load ${title.toLowerCase()}`} error={q.error} onRetry={q.refetch} className="py-8" /> : children(q.data as T)}
    </Card>
  );
}

export function Dashboard() {
  const { data: s } = useSession();
  const today = todayIn(s?.clinic.timezone);
  const [days, setDays] = useState(30);
  const [doctorId, setDoctorId] = useState("");
  const range = { from: addDays(today, -(days - 1)), to: today, doctorId: doctorId || undefined };
  const docs = useQuery({ queryKey: ["doctors"], queryFn: () => doctors.list(), select: (d) => d.items });
  const k = useQuery({ queryKey: ["analytics", "kpis", range], queryFn: () => analytics.kpis(range) });
  const rev = useQuery({ queryKey: ["analytics", "rev", range], queryFn: () => analytics.revenueTrend(range) });
  const load = useQuery({ queryKey: ["analytics", "load", range], queryFn: () => analytics.doctorLoad(range) });
  const heat = useQuery({ queryKey: ["analytics", "heat", range], queryFn: () => analytics.heatmap(range) });
  const dx = useQuery({ queryKey: ["analytics", "dx", range], queryFn: () => analytics.topDiagnoses(range) });
  const beds = useQuery({ queryKey: ["analytics", "beds"], queryFn: () => analytics.beds() });
  const due = useQuery({ queryKey: ["analytics", "due"], queryFn: () => analytics.outstanding() });
  const csv = (r: "revenue" | "doctor-load" | "diagnoses" | "outstanding") => (
    <a href={analytics.csvUrl(r, range)} className="inline-flex h-8 items-center gap-1.5 rounded-sm px-2.5 text-caption text-ink-2 hover:bg-sunk hover:text-ink"><DownloadSimple size={14} aria-hidden /> CSV</a>
  );

  return (
    <div>
      {/* sticky filter bar */}
      <div className="sticky top-0 z-10 -mx-4 mb-6 flex flex-wrap items-center gap-3 border-b border-rule bg-paper px-4 py-3 md:-mx-6 md:px-6 lg:top-0">
        <div role="group" aria-label="Period" className="flex gap-1">
          {RANGES.map((r) => (
            <button key={r.days} type="button" aria-pressed={days === r.days} onClick={() => setDays(r.days)}
              className={cn("h-9 rounded-sm border px-3 text-body", days === r.days ? "border-ink bg-ink text-paper" : "border-rule bg-raised text-ink-2 hover:text-ink")}>{r.label}</button>
          ))}
        </div>
        <label htmlFor="dash-doctor" className="sr-only">Doctor</label>
        <Select id="dash-doctor" value={doctorId} onChange={(e) => setDoctorId(e.target.value)} className="w-56">
          <option value="">All doctors</option>
          {docs.data?.map((d) => <option key={d.id} value={d.id}>{d.fullName}</option>)}
        </Select>
        <p className="ml-auto text-caption text-ink-3">Revenue, beds and dues are clinic-wide; the doctor filter applies to visits, no-shows and diagnoses.</p>
      </div>

      <dl className="mb-6 grid gap-px overflow-hidden rounded-lg bg-rule shadow-hair sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: "Collected", node: k.data && <CountUp value={Number(k.data.revenue)} format={formatMoneyCompact} />, delta: k.data && <Delta now={Number(k.data.revenue)} before={Number(k.data.revenuePrev)} fmt={formatMoneyCompact} /> },
          { label: "Visits completed", node: k.data && <CountUp value={k.data.visits} />, delta: k.data && <Delta now={k.data.visits} before={k.data.visitsPrev} /> },
          { label: "No-show rate", node: k.data && (k.data.noShowRate == null ? "—" : <CountUp value={k.data.noShowRate} format={(n) => formatPercent(n)} />), delta: k.data && <Delta now={k.data.noShowRate} before={k.data.noShowRatePrev} invert unit=" pts" /> },
          { label: "Average wait", node: k.data && (k.data.avgWaitMinutes == null ? "—" : <CountUp value={k.data.avgWaitMinutes} format={(n) => `${Math.round(n)} min`} />), delta: k.data && <span className="text-caption text-ink-3">Beds occupied now: {formatPercent(k.data.bedOccupancy)}</span> },
        ].map((c) => (
          <div key={c.label} className="bg-raised px-5 py-4">
            <Eyebrow>{c.label}</Eyebrow>
            <dd className="mt-1 font-display text-display-s font-medium text-ink tabular-nums">{k.isError ? "—" : k.isPending ? <Skeleton className="h-8 w-24" /> : c.node}</dd>
            <div className="mt-1 min-h-4">{c.delta}</div>
          </div>
        ))}
      </dl>
      {k.isError && <ErrorState title="Couldn't load the headline figures" error={k.error} onRetry={() => k.refetch()} className="mb-6 py-6" />}

      <div className="grid gap-6 xl:grid-cols-2">
        <Panel title="Money in" sub="Collected per day; the dashed line is the previous period" q={rev} action={csv("revenue")}>
          {(d) => d.points.every((p) => Number(p.collected) === 0)
            ? <EmptyState title="No payments in this period" className="py-8">Pick a longer period.</EmptyState>
            : <TrendChart label="Money collected per day" current={d.points.map((p) => ({ date: p.date, value: Number(p.collected) }))} previous={d.previous.map((p) => ({ date: p.date, value: Number(p.collected) }))} />}
        </Panel>
        <Panel title="Doctor load" sub="Completed visits, with no-shows" q={load} action={csv("doctor-load")}>
          {(d) => d.rows.length === 0 ? <EmptyState title="No visits in this period" className="py-8" /> : (
            <Bars label="Completed visits per doctor" rows={d.rows.slice(0, 10).map((r) => ({ key: r.doctorId, label: r.name, sub: r.department, value: r.completed, valueLabel: `${r.completed} · ${r.noShows} missed` }))} />
          )}
        </Panel>
        <Panel title="When patients do not come" sub="No-show rate by weekday and hour" q={heat}>
          {(d) => d.cells.length === 0 ? <EmptyState title="No finished visits in this period" className="py-8" /> : <div className="overflow-x-auto"><Heatmap label="No-show rate by weekday and hour" cells={d.cells} /></div>}
        </Panel>
        <Panel title="Top diagnoses" sub="Most recorded in the period" q={dx} action={csv("diagnoses")}>
          {(d) => d.rows.length === 0 ? <EmptyState title="No diagnoses recorded in this period" className="py-8" /> : (
            <ol className="divide-y divide-rule">
              {d.rows.map((r) => (
                <li key={r.icdCode} className="flex items-baseline gap-3 py-2">
                  <span className="w-6 font-mono text-caption text-ink-3">{r.rank}</span>
                  <span className="flex-1 text-body text-ink"><span className="font-mono text-ink-2">{r.icdCode}</span> {r.title}</span>
                  <span className="font-mono text-body tabular-nums text-ink">{r.count}</span>
                </li>
              ))}
            </ol>
          )}
        </Panel>
        <Panel title="Beds" sub="Occupied right now" q={beds}>
          {(d) => d.wards.length === 0 ? <EmptyState title="No wards set up" className="py-8" /> : (
            <ul className="flex flex-col gap-4">
              {d.wards.map((w) => (
                <li key={w.wardId}>
                  <div className="mb-1.5 flex items-baseline justify-between"><span className="text-body text-ink">{w.name}</span><span className="font-mono text-caption text-ink-2">{w.occupied} of {w.beds} · {formatPercent(w.rate)}</span></div>
                  <div className="flex flex-wrap gap-1" aria-label={`${w.occupied} of ${w.beds} beds occupied`}>
                    {Array.from({ length: w.beds }, (_, i) => <span key={i} className={cn("h-5 w-7 rounded-sm", i < w.occupied ? "bg-clay" : "bg-sunk shadow-hair")} />)}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Still to collect" sub="Oldest unpaid invoices" q={due} action={csv("outstanding")}>
          {(d) => d.rows.length === 0 ? <EmptyState title="Nothing outstanding" className="py-8">Every issued invoice is paid.</EmptyState> : (
            <Table aria-label="Outstanding invoices">
              <thead><tr><Th>Invoice</Th><Th>Patient</Th><Th className="text-right">Due</Th><Th className="hidden text-right sm:table-cell">Days</Th></tr></thead>
              <tbody>
                {d.rows.slice(0, 8).map((r) => (
                  <Tr key={r.invoiceId}>
                    <Td className="font-mono"><a href={`/app/billing/${r.invoiceId}`} className="hover:underline underline-offset-4">{r.invoiceNo}</a></Td>
                    <Td>{r.patientName}</Td>
                    <Td className="text-right font-mono tabular-nums">{formatMoney(r.due)}</Td>
                    <Td className="hidden text-right font-mono tabular-nums text-ink-2 sm:table-cell">{r.daysOverdue}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </Panel>
      </div>
    </div>
  );
}
