"use client";
import { PaperPlaneRight } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Bars } from "@/components/charts/Bars";
import { TrendChart } from "@/components/charts/TrendChart";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Field";
import { Skeleton } from "@/components/ui/States";
import { Table, Td, Th, Tr } from "@/components/ui/Table";
import { isApiError } from "@/lib/api/client";
import { ask, type AskAnswer } from "@/lib/api/endpoints";
import { formatDateTime } from "@/lib/format";

const num = (v: unknown) => Number(v);

function Result({ a }: { a: AskAnswer }) {
  const xi = a.columns.findIndex((c) => c.name === a.chart.x);
  const yi = a.columns.findIndex((c) => c.name === a.chart.y);
  return (
    <Card className="flex flex-col gap-5">
      <p className="text-lead text-ink">{a.summary}</p>
      {a.chart.kind === "number" && <p className="font-display text-display-m font-medium tabular-nums text-ink">{String(a.rows[0]?.[0] ?? "—")}</p>}
      {a.chart.kind === "line" && xi >= 0 && yi >= 0 && <TrendChart label={a.summary} current={a.rows.map((r) => ({ date: String(r[xi]), value: num(r[yi]) }))} />}
      {a.chart.kind === "bar" && xi >= 0 && yi >= 0 && (
        <Bars label={a.summary} rows={a.rows.slice(0, 15).map((r, i) => ({ key: String(i), label: String(r[xi]), value: num(r[yi]), valueLabel: String(r[yi]) }))} />
      )}
      <Table aria-label="Answer rows">
        <thead><tr>{a.columns.map((c) => <Th key={c.name} className={c.type === "numeric" || c.type === "integer" ? "text-right" : ""}>{c.name.replace(/_/g, " ")}</Th>)}</tr></thead>
        <tbody>{a.rows.slice(0, 50).map((r, i) => <Tr key={i}>{r.map((v, j) => <Td key={j} className={a.columns[j]!.type === "numeric" || a.columns[j]!.type === "integer" ? "text-right font-mono tabular-nums" : ""}>{String(v ?? "—")}</Td>)}</Tr>)}</tbody>
      </Table>
      <details>
        <summary className="cursor-pointer text-body text-tide">The SQL that ran ({a.mode} mode)</summary>
        <pre className="mt-2 overflow-auto rounded-sm bg-sunk p-3 font-mono text-caption leading-5 text-ink">{a.sql}</pre>
        <p className="mt-2 text-caption text-ink-3">Read-only, on views without names or phone numbers, stopped after 3 seconds.</p>
      </details>
    </Card>
  );
}

export function AskPage() {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const sugg = useQuery({ queryKey: ["ask", "suggestions"], queryFn: () => ask.suggestions(), select: (d) => d.items });
  const hist = useQuery({ queryKey: ["ask", "history"], queryFn: () => ask.history(), select: (d) => d.items });
  const m = useMutation({ mutationFn: (q: string) => ask.ask(q), onSettled: () => qc.invalidateQueries({ queryKey: ["ask", "history"] }) });
  const go = (q: string) => { setText(q); m.mutate(q); };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
      <div className="flex flex-col gap-5">
        <form onSubmit={(e) => { e.preventDefault(); if (text.trim().length >= 3) m.mutate(text.trim()); }} className="flex gap-2">
          <label htmlFor="ask-q" className="sr-only">Your question</label>
          <Input id="ask-q" value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask about visits, money, diagnoses or beds" className="h-11 text-lead" maxLength={300} autoComplete="off" />
          <Button type="submit" variant="primary" size="lg" loading={m.isPending} icon={<PaperPlaneRight size={18} aria-hidden />}>Ask</Button>
        </form>
        {!m.data && !m.isError && !m.isPending && (
          <div><p className="mb-2 text-body text-ink-2">Try one of these:</p><div className="flex flex-wrap gap-2">
            {sugg.data?.map((q) => <button key={q} type="button" onClick={() => go(q)} className="rounded-sm border border-rule bg-raised px-3 py-2 text-left text-body text-ink hover:border-rule-strong">{q}</button>)}
          </div></div>
        )}
        {m.isError && <p role="alert" className="rounded-sm bg-oxblood-wash px-4 py-3 text-body text-oxblood">{isApiError(m.error) ? m.error.message : "Something went wrong. Try again."}</p>}
        {m.isPending && (
          <div aria-busy="true" className="flex flex-col gap-3 rounded-lg bg-raised p-5 shadow-hair">
            <Skeleton className="h-6 w-2/3" />
            <Skeleton className="h-40" />
            {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-8" />)}
          </div>
        )}
        {m.data && !m.isPending && <Result a={m.data} />}
      </div>
      <aside>
        <Card><h2 className="text-title font-medium text-ink">Recent</h2>
          {hist.isPending ? <div className="mt-2 flex flex-col gap-2" aria-busy="true">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-8" />)}</div> : hist.isError ? <p className="mt-2 text-body text-oxblood">Couldn&apos;t load your questions. <button type="button" className="underline underline-offset-4" onClick={() => hist.refetch()}>Try again</button></p> : hist.data?.length ? <ul className="mt-2 divide-y divide-rule">{hist.data.slice(0, 8).map((h) => <li key={h.id} className="py-2"><button type="button" className="text-left text-body text-ink hover:underline underline-offset-4" onClick={() => go(h.question)}>{h.question}</button><p className="text-caption text-ink-3">{h.status === "ok" ? `${h.rowCount} ${h.rowCount === 1 ? "row" : "rows"}` : h.status === "rejected" ? "Refused by the guard" : "Could not run"} · {formatDateTime(h.createdAt)}</p></li>)}</ul> : <p className="mt-2 text-body text-ink-3">Your questions will be listed here.</p>}
        </Card>
      </aside>
    </div>
  );
}
