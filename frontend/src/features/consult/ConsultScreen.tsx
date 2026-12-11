"use client";
import { CheckCircle, Warning } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { StatusBadge } from "@/components/ui/Badge";
import { Badge } from "@/components/ui/Badge";
import { ButtonLink } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ErrorState, Skeleton } from "@/components/ui/States";
import { DESK, useSession } from "@/features/auth/useSession";
import { isApiError } from "@/lib/api/client";
import { consultations } from "@/lib/api/endpoints";
import { ageFrom, formatDate, formatMoney, formatTime, humanize } from "@/lib/format";
import { ConsultationForm } from "./ConsultationForm";

export function ConsultScreen({ appointmentId }: { appointmentId: string }) {
  const { data: session } = useSession();
  // Kept here, not in the form: the view reloads after completion and the form remounts with the new status.
  const [done, setDone] = useState<{ invoiceId: string; invoiceNo: string; total: string } | null>(null);
  const q = useQuery({ queryKey: ["consultation", appointmentId], queryFn: () => consultations.view(appointmentId) });

  if (q.isPending)
    return (
      <div className="flex flex-col gap-4" role="status" aria-label="Loading the visit">
        <Skeleton className="h-9 w-72" /><Skeleton className="h-24 w-full" /><Skeleton className="h-64 w-full" />
      </div>
    );
  if (q.isError) {
    // For a doctor, another doctor's visit is a 404 by design (it is not theirs to read); retrying cannot help.
    if (session?.user.role === "doctor" && isApiError(q.error, "not_found")) {
      return (
        <ErrorState
          title="This visit is not on your list"
          error={new Error("A doctor can open only their own visits. If this patient should be yours, ask the front desk to check the booking.")}
        />
      );
    }
    return <ErrorState title="Couldn't open this visit" error={q.error} onRetry={() => q.refetch()} />;
  }
  const v = q.data;
  if (done) {
    return (
      <Card className="mx-auto max-w-lg text-center">
        <CheckCircle size={32} className="mx-auto text-moss" aria-hidden />
        <h2 className="mt-3 font-display text-display-s font-medium text-ink">Visit completed</h2>
        <p className="mt-2 text-body text-ink-2">
          Invoice <span className="font-mono text-ink">{done.invoiceNo}</span> was issued for <span className="font-mono text-ink">{formatMoney(done.total)}</span>.
        </p>
        <div className="mt-6 flex justify-center gap-2">
          <ButtonLink href="/app" variant="primary">Back to today</ButtonLink>
          {session && DESK.includes(session.user.role) && <ButtonLink href={`/app/billing/${done.invoiceId}`}>Open invoice</ButtonLink>}
          <ButtonLink href={`/app/patients/${v.patient.id}`}>Open patient record</ButtonLink>
        </div>
      </Card>
    );
  }
  const a = v.appointment;
  const canWrite = session?.user.role === "doctor" && session.user.id === a.doctor.id && a.status === "in_consultation";

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4 border-b border-rule pb-5">
        <div>
          <p className="font-mono text-body text-ink-2">{v.patient.mrn} · Token {a.tokenNo}</p>
          <h1 className="mt-1 font-display text-display-s font-medium tracking-tight text-ink">{v.patient.fullName}</h1>
          <p className="mt-1 text-body text-ink-2">
            {ageFrom(v.patient.dateOfBirth)} yrs · {humanize(v.patient.gender)}{v.patient.bloodGroup ? ` · ${v.patient.bloodGroup}` : ""} · {a.doctor.fullName} · {formatDate(a.visitDate)}, {formatTime(a.slotStart)}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <StatusBadge status={a.status} />
          <Link href={`/app/patients/${v.patient.id}`} className="text-body text-tide hover:underline underline-offset-4">Patient record</Link>
        </div>
      </div>

      {v.patient.allergies.length > 0 && (
        <div role="note" className="mb-6 flex flex-wrap items-center gap-2 rounded-lg bg-oxblood-wash px-4 py-3 text-body text-oxblood">
          <Warning size={18} weight="bold" aria-hidden />
          <span className="font-medium">Allergies:</span>
          {v.patient.allergies.map((al) => (
            <span key={al.allergen} className="inline-flex items-center gap-1">
              {al.allergen}
              <Badge tone={al.severity === "severe" ? "oxblood" : al.severity === "moderate" ? "saffron" : "muted"} className="bg-raised">{humanize(al.severity)}</Badge>
            </span>
          ))}
        </div>
      )}

      {/* keyed so a reload after saving starts from the stored record */}
      <ConsultationForm key={`${a.id}-${v.consultation?.id ?? "new"}-${a.status}`} view={v} canWrite={canWrite} onCompleted={setDone} />
    </div>
  );
}
