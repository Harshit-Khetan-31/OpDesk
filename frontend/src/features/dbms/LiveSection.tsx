"use client";
import { useMutation, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ErrorState, Skeleton } from "@/components/ui/States";
import { Table, Td, Th, Tr } from "@/components/ui/Table";
import { useSession } from "@/features/auth/useSession";
import { dbms } from "@/lib/api/endpoints";
import { cn } from "@/lib/cn";

function Sql({ title, sub, sql }: { title: string; sub?: string; sql: string }) {
  return (
    <details className="group border-b border-rule py-2">
      <summary className="flex cursor-pointer list-none items-baseline gap-3 text-body text-ink"><span className="font-mono">{title}</span>{sub && <span className="text-caption text-ink-3">{sub}</span>}<span className="ml-auto text-caption text-tide group-open:hidden">show SQL</span></summary>
      <pre className="mt-2 max-h-80 overflow-auto rounded-sm bg-sunk p-3 font-mono text-caption leading-5 text-ink">{sql}</pre>
    </details>
  );
}

function Demo({ title, what, run, children }: { title: string; what: string; run: () => Promise<unknown>; children: (d: never) => ReactNode }) {
  const m = useMutation({ mutationFn: run });
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-xl"><h3 className="text-title font-medium text-ink">{title}</h3><p className="mt-1 text-body text-ink-2">{what}</p></div>
        <Button variant="secondary" loading={m.isPending} onClick={() => m.mutate()}>{m.data ? "Run again" : "Run it"}</Button>
      </div>
      {m.isError && <p role="alert" className="mt-3 rounded-sm bg-oxblood-wash px-3 py-2 text-body text-oxblood">{m.error instanceof Error ? m.error.message : "The demo failed."}</p>}
      {m.data !== undefined && <div className="mt-4 border-t border-rule pt-4">{children(m.data as never)}</div>}
    </Card>
  );
}

const Plan = ({ lines, tone }: { lines: string[]; tone: string }) => (
  <div><p className={cn("mb-1 text-caption font-medium", tone)}>{tone.includes("oxblood") ? "Without index scans" : "With index scans"}</p><pre className="max-h-56 overflow-auto rounded-sm bg-sunk p-3 font-mono text-caption leading-5 text-ink">{lines.join("\n")}</pre></div>
);

function Explain({ id, title, what }: { id: "day-list" | "payments-range"; title: string; what: string }) {
  return (
    <Demo title={title} what={what} run={() => dbms.explain(id)}>
      {(d: Awaited<ReturnType<typeof dbms.explain>>) => (
        <div className="flex flex-col gap-4">
          <pre className="overflow-auto rounded-sm bg-sunk p-3 font-mono text-caption text-ink">{d.sql}</pre>
          <p className="text-body text-ink">Execution time <span className="font-mono text-oxblood">{d.msBefore} ms</span> without the index, <span className="font-mono text-moss">{d.msAfter} ms</span> with it.</p>
          <div className="grid gap-4 lg:grid-cols-2"><Plan lines={d.planBefore} tone="text-oxblood" /><Plan lines={d.planAfter} tone="text-moss" /></div>
        </div>
      )}
    </Demo>
  );
}

export function LiveSection() {
  const { data: s } = useSession();
  const owner = s?.user.role === "owner";
  const q = useQuery({ queryKey: ["dbms", "overview"], queryFn: () => dbms.overview(), enabled: owner, retry: false });
  const [tab, setTab] = useState<"views" | "triggers" | "functions" | "indexes">("views");
  if (!owner)
    return <p>The row counts, the SQL of every view, trigger and function, and the live demos run against the demo database for the clinic owner. <Link href="/login" className="font-medium text-tide underline-offset-4 hover:underline">Sign in as the owner</Link> to run them.</p>;
  if (q.isPending) return <Skeleton className="h-40 w-full" />;
  if (q.isError) return <ErrorState title="Live demos are not available" error={q.error} className="items-start py-4 text-left" />;
  const o = q.data;
  const list = tab === "views" ? o.views.map((v) => ({ k: v.name, sub: undefined, sql: v.sql })) : tab === "triggers" ? o.triggers.map((t) => ({ k: t.name, sub: t.table, sql: t.sql }))
    : tab === "functions" ? o.functions.map((f) => ({ k: f.name, sub: undefined, sql: f.sql })) : o.indexes.map((i) => ({ k: i.name, sub: i.table, sql: i.sql }));
  return (
    <div className="flex max-w-none flex-col gap-8">
      <div>
        <h3 className="text-title font-medium text-ink">What is in the database</h3>
        <p className="mt-1 text-body text-ink-2">Row counts for the signed-in clinic ({o.tables.length} tables; the two catalogs show every row).</p>
        <div className="mt-3 grid gap-x-8 sm:grid-cols-2 lg:grid-cols-3">{o.tables.map((t) => <div key={t.name} className="flex justify-between border-b border-rule py-1.5 text-body"><span className="font-mono text-ink-2">{t.name}</span><span className="font-mono tabular-nums text-ink">{t.rows.toLocaleString("en-IN")}</span></div>)}</div>
      </div>
      <div>
        <div role="tablist" className="flex flex-wrap gap-2">
          {(["views", "triggers", "functions", "indexes"] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cn("h-9 rounded-sm border px-3 text-body", tab === t ? "border-ink bg-ink text-paper" : "border-rule bg-raised text-ink-2 hover:text-ink")}>{t[0]!.toUpperCase() + t.slice(1)} ({o[t].length})</button>
          ))}
        </div>
        <div className="mt-3">{list.map((x) => <Sql key={`${tab}-${x.k}`} title={x.k} sub={x.sub} sql={x.sql} />)}</div>
      </div>
      <div className="flex flex-col gap-4">
        <h3 className="text-title font-medium text-ink">Try it live</h3>
        <Demo title="Twenty people book the same slot" what="Twenty bookings for one doctor and one future slot start at the same instant. The doctor's row is locked, so they go through one at a time, and the exclusion constraint refuses every one after the first. The winning visit is cancelled afterwards, which leaves one cancelled row marked “DBMS demo”." run={() => dbms.concurrency()}>
          {(d: Awaited<ReturnType<typeof dbms.concurrency>>) => (
            <div className="text-body text-ink"><p><span className="font-mono text-moss">{d.succeeded} accepted</span> · <span className="font-mono text-oxblood">{d.rejected} refused</span> of {d.attempts} ({Object.entries(d.errors).map(([k, n]) => `${n} × ${k}`).join(", ")})</p><p className="mt-1 text-ink-2">{d.slot.doctor} · {new Date(d.slot.start).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</p></div>
          )}
        </Demo>
        <Demo title="A transaction that is rolled back" what="A discharge with an impossible date fails, then a real discharge runs and bills the patient, and the whole transaction is rolled back. The counts before and after must match." run={() => dbms.rollback()}>
          {(d: Awaited<ReturnType<typeof dbms.rollback>>) => (
            <div className="flex flex-col gap-3">
              {d.failure && <p className="text-body text-ink-2">The failed attempt: <span className="font-mono text-oxblood">{d.failure.code}</span> {d.failure.message}</p>}
              <Table aria-label="Counts at each step"><thead><tr><Th>Step</Th><Th className="text-right">Open admissions</Th><Th className="text-right">Invoices</Th></tr></thead><tbody>
                {([["Before", d.before], ["After the failed attempt", d.afterFailedAttempt], ["Inside the successful attempt", d.insideSuccessfulAttempt], ["After rollback", d.after]] as const).map(([l, c]) => <Tr key={l}><Td>{l}</Td><Td className="text-right font-mono tabular-nums">{c.openAdmissions}</Td><Td className="text-right font-mono tabular-nums">{c.invoices}</Td></Tr>)}
              </tbody></Table>
              <p className={cn("text-body font-medium", d.rolledBack ? "text-moss" : "text-oxblood")}>{d.rolledBack ? "Nothing changed: the database is exactly as it was." : "The counts differ."}</p>
            </div>
          )}
        </Demo>
        <Explain id="day-list" title="An index, before and after" what="A doctor's day list in token order, planned twice inside one transaction: first with index scans switched off, then normally. Nothing is dropped or changed." />
        <Explain id="payments-range" title="The same, for money collected" what="Money collected over the last 30 days, using the composite index on (clinic, payment time)." />
        <Demo title="Row-level security" what="One query text, three tenant contexts. The database adds the clinic filter to every statement, so the same query returns your clinic's rows, nothing for a clinic that does not exist, and nothing when no clinic is set." run={() => dbms.rls()}>
          {(d: Awaited<ReturnType<typeof dbms.rls>>) => (
            <Table aria-label="Rows visible per context"><thead><tr><Th>Context</Th><Th className="text-right">Patients</Th><Th className="text-right">Appointments</Th></tr></thead><tbody>
              {d.rows.map((r) => <Tr key={r.context}><Td className="font-mono">{r.context}</Td><Td className="text-right font-mono tabular-nums">{r.patients}</Td><Td className="text-right font-mono tabular-nums">{r.appointments}</Td></Tr>)}
            </tbody></Table>
          )}
        </Demo>
      </div>
    </div>
  );
}
