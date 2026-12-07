"use client";
import { useInfiniteQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState, ErrorState, SkeletonRows } from "@/components/ui/States";
import { Table, Td, Th, Tr } from "@/components/ui/Table";
import { invoices } from "@/lib/api/endpoints";
import type { InvoiceStatus } from "@/lib/api/types";
import { cn } from "@/lib/cn";
import { formatDate, formatMoney, humanize } from "@/lib/format";

const FILTERS: { value: InvoiceStatus | ""; label: string }[] = [
  { value: "", label: "All" },
  { value: "issued", label: "Issued" },
  { value: "partially_paid", label: "Partly paid" },
  { value: "paid", label: "Paid" },
];

export function BillingList() {
  const [status, setStatus] = useState<InvoiceStatus | "">("");
  const q = useInfiniteQuery({
    queryKey: ["invoices", "list", status],
    queryFn: ({ pageParam }) => invoices.list({ ...(status ? { status } : {}), cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (l) => l.nextCursor,
  });
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            aria-pressed={status === f.value}
            onClick={() => setStatus(f.value)}
            className={cn(
              "h-9 rounded-sm border px-3 text-body transition-colors duration-(--duration-fast)",
              status === f.value ? "border-ink bg-ink text-paper" : "border-rule bg-raised text-ink-2 hover:border-rule-strong hover:text-ink",
            )}
          >
            {f.label}
          </button>
        ))}
      </div>

      {q.isPending ? (
        <div className="rounded-lg bg-raised shadow-hair"><SkeletonRows rows={8} cols={6} /></div>
      ) : q.isError ? (
        <ErrorState title="Couldn't load invoices" error={q.error} onRetry={() => q.refetch()} />
      ) : rows.length === 0 ? (
        <div className="rounded-lg bg-raised shadow-hair">
          <EmptyState title={status ? `No ${humanize(status).toLowerCase()} invoices` : "No invoices yet"}>
            Invoices appear here when a doctor completes a consultation.
          </EmptyState>
        </div>
      ) : (
        <Table aria-label="Invoices">
          <thead>
            <tr>
              <Th className="w-44">Invoice</Th>
              <Th>Patient</Th>
              <Th className="hidden w-28 md:table-cell">Issued</Th>
              <Th className="w-28 text-right">Total</Th>
              <Th className="hidden w-28 text-right md:table-cell">Due</Th>
              <Th className="w-36">Status</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((i) => (
              <Tr key={i.id}>
                <Td className="font-mono">
                  <Link href={`/app/billing/${i.id}`} className="font-medium hover:underline underline-offset-4">{i.invoiceNo}</Link>
                </Td>
                <Td>{i.patient.fullName} <span className="ml-1 font-mono text-caption text-ink-3">{i.patient.mrn}</span></Td>
                <Td className="hidden text-ink-2 md:table-cell">{formatDate(i.issuedAt ?? i.createdAt)}</Td>
                <Td className="text-right font-mono tabular-nums">{formatMoney(i.total)}</Td>
                <Td className={cn("hidden text-right font-mono tabular-nums md:table-cell", Number(i.amountDue) > 0 ? "text-oxblood" : "text-ink-3")}>{formatMoney(i.amountDue)}</Td>
                <Td><StatusBadge status={i.status} /></Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      {q.hasNextPage && (
        <div className="flex justify-center">
          <Button onClick={() => q.fetchNextPage()} loading={q.isFetchingNextPage}>Load more</Button>
        </div>
      )}
    </div>
  );
}
