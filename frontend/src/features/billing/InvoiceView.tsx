"use client";
import { FilePdf, Money } from "@phosphor-icons/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, Eyebrow } from "@/components/ui/Card";
import { Dialog } from "@/components/ui/Dialog";
import { Field, Input, Select } from "@/components/ui/Field";
import { ErrorState, Skeleton } from "@/components/ui/States";
import { Table, Td, Th, Tr } from "@/components/ui/Table";
import { isApiError } from "@/lib/api/client";
import { invoices } from "@/lib/api/endpoints";
import type { Invoice, PaymentMethod } from "@/lib/api/types";
import { cn } from "@/lib/cn";
import { formatDate, formatDateTime, formatMoney, humanize } from "@/lib/format";

const METHODS: { value: PaymentMethod; label: string }[] = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "card", label: "Card" },
  { value: "insurance", label: "Insurance" },
];

function PaymentDialog({ inv, open, onOpenChange }: { inv: Invoice; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const [amount, setAmount] = useState(inv.amountDue);
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const updated = await invoices.pay(inv.id, { amount: amount.trim(), method, ...(reference.trim() ? { reference: reference.trim() } : {}) });
      qc.setQueryData(["invoices", inv.id], updated); // the badge and the figures change at once
      qc.invalidateQueries({ queryKey: ["invoices", "list"] });
      toast.success(updated.status === "paid" ? `Paid in full · ${updated.invoiceNo}` : `Payment recorded · ${formatMoney(updated.amountDue)} still due`);
      onOpenChange(false);
    } catch (err) {
      setError(
        isApiError(err, "overpayment") ? `That is more than the ${formatMoney(inv.amountDue)} still due. Enter the due amount or less.`
        : isApiError(err) ? err.fields?.amount ?? err.message : "Couldn't record the payment.",
      );
      qc.invalidateQueries({ queryKey: ["invoices", inv.id] });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Record payment" description={`${inv.invoiceNo} · ${formatMoney(inv.amountDue)} due`} className="w-[min(440px,calc(100vw-32px))]">
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <Field label="Amount (₹)" htmlFor="pay-amount" hint="Part payments are fine; the invoice closes when the due amount reaches zero.">
          <Input id="pay-amount" inputMode="decimal" className="font-mono" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
        </Field>
        <Field label="Method" htmlFor="pay-method">
          <Select id="pay-method" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
            {METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </Select>
        </Field>
        <Field label="Reference" htmlFor="pay-ref" optional hint="UPI reference or last 4 digits of the card">
          <Input id="pay-ref" className="font-mono" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} />
        </Field>
        {error && <p role="alert" className="rounded-sm bg-oxblood-wash px-3 py-2 text-body text-oxblood">{error}</p>}
        <div className="flex justify-end gap-2 border-t border-rule pt-4">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" variant="primary" loading={busy}>Record payment</Button>
        </div>
      </form>
    </Dialog>
  );
}

export function InvoiceView({ id }: { id: string }) {
  const [paying, setPaying] = useState(false);
  const q = useQuery({ queryKey: ["invoices", id], queryFn: () => invoices.get(id) });

  if (q.isPending)
    return (
      <div className="flex flex-col gap-4" role="status" aria-label="Loading invoice">
        <Skeleton className="h-9 w-72" /><Skeleton className="h-48 w-full" /><Skeleton className="h-32 w-full" />
      </div>
    );
  if (q.isError) return <ErrorState title="Couldn't open this invoice" error={q.error} onRetry={() => q.refetch()} />;
  const inv = q.data;
  const payable = inv.status === "issued" || inv.status === "partially_paid";

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4 border-b border-rule pb-5">
        <div>
          <p className="font-mono text-body text-ink-2">{inv.invoiceNo}</p>
          <h1 className="mt-1 font-display text-display-s font-medium tracking-tight text-ink">{inv.patient.fullName}</h1>
          <p className="mt-1 text-body text-ink-2">
            <Link href={`/app/patients/${inv.patient.id}`} className="font-mono text-tide hover:underline underline-offset-4">{inv.patient.mrn}</Link>
            {" · "}{inv.issuedAt ? `Issued ${formatDate(inv.issuedAt)}` : `Created ${formatDate(inv.createdAt)}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={inv.status} />
          <a
            href={invoices.pdfUrl(inv.id)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-9 items-center gap-2 rounded-sm bg-raised px-4 text-body text-ink shadow-hair hover:bg-sunk"
          >
            <FilePdf size={16} aria-hidden /> Open PDF
          </a>
          {payable && <Button variant="primary" icon={<Money size={16} aria-hidden />} onClick={() => setPaying(true)}>Record payment</Button>}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex flex-col gap-6">
          <Table aria-label="Invoice lines">
            <thead>
              <tr>
                <Th className="w-10 text-right">#</Th><Th>Description</Th><Th className="w-20 text-right">Qty</Th>
                <Th className="hidden w-28 text-right sm:table-cell">Rate</Th><Th className="w-28 text-right">Amount</Th>
              </tr>
            </thead>
            <tbody>
              {inv.items.map((it) => (
                <Tr key={it.lineNo}>
                  <Td className="text-right font-mono text-ink-3">{it.lineNo}</Td>
                  <Td>{it.description} <span className="text-caption text-ink-3">{humanize(it.itemType)}</span></Td>
                  <Td className="text-right font-mono tabular-nums">{Number(it.quantity)}</Td>
                  <Td className="hidden text-right font-mono tabular-nums text-ink-2 sm:table-cell">{formatMoney(it.unitPrice)}</Td>
                  <Td className="text-right font-mono tabular-nums">{formatMoney(it.amount)}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>

          <Card>
            <CardHeader title="Payments" />
            {inv.payments.length === 0 ? (
              <p className="text-body text-ink-3">{payable ? "No payment recorded yet." : "No payments on this invoice."}</p>
            ) : (
              <ul className="divide-y divide-rule">
                {inv.payments.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2.5">
                    <span className="text-body text-ink">{METHODS.find((m) => m.value === p.method)?.label ?? p.method}{p.reference ? <span className="ml-2 font-mono text-caption text-ink-2">{p.reference}</span> : null}</span>
                    <span className="font-mono text-body tabular-nums text-ink">{formatMoney(p.amount)}</span>
                    <span className="w-full text-caption text-ink-3">{formatDateTime(p.paidAt)} · received by {p.receivedBy}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <Card className="lg:sticky lg:top-6 lg:self-start">
          <Eyebrow>Totals</Eyebrow>
          <dl className="mt-3 grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 font-mono text-body tabular-nums">
            <dt className="font-sans text-ink-2">Subtotal</dt><dd className="text-right">{formatMoney(inv.subtotal)}</dd>
            {Number(inv.discount) > 0 && (<><dt className="font-sans text-ink-2">Discount</dt><dd className="text-right">− {formatMoney(inv.discount)}</dd></>)}
            {Number(inv.tax) > 0 && (<><dt className="font-sans text-ink-2">Tax</dt><dd className="text-right">{formatMoney(inv.tax)}</dd></>)}
            <dt className="border-t border-rule pt-2 font-sans font-medium text-ink">Total</dt>
            <dd className="border-t border-rule pt-2 text-right font-medium">{formatMoney(inv.total)}</dd>
            <dt className="font-sans text-ink-2">Paid</dt><dd className="text-right">{formatMoney(inv.amountPaid)}</dd>
            <dt className="font-sans font-medium text-ink">Amount due</dt>
            <dd className={cn("text-right font-medium", Number(inv.amountDue) > 0 ? "text-oxblood" : "text-moss")}>{formatMoney(inv.amountDue)}</dd>
          </dl>
        </Card>
      </div>

      {payable && <PaymentDialog key={`${inv.id}-${inv.amountPaid}`} inv={inv} open={paying} onOpenChange={setPaying} />}
    </div>
  );
}
