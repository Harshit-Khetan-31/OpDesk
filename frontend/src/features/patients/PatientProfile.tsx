"use client";
import { CalendarPlus, PencilSimple, Warning } from "@phosphor-icons/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Card, CardHeader, Eyebrow } from "@/components/ui/Card";
import { Dialog } from "@/components/ui/Dialog";
import { ErrorState, Skeleton } from "@/components/ui/States";
import { DESK, useSession } from "@/features/auth/useSession";
import { patients } from "@/lib/api/endpoints";
import { ageFrom, formatDate, formatMoney, humanize } from "@/lib/format";
import { PatientForm } from "./PatientForm";
import { Timeline } from "./Timeline";

function Stat({ label, value, nowrap }: { label: string; value: string; nowrap?: boolean }) {
  return (
    <div>
      <Eyebrow>{label}</Eyebrow>
      <p className={`mt-1 font-medium text-ink tabular-nums ${nowrap ? "whitespace-nowrap" : ""} font-mono text-lead`}>{value}</p>
    </div>
  );
}

export function PatientProfile({ id }: { id: string }) {
  const qc = useQueryClient();
  const { data: session } = useSession();
  const [editing, setEditing] = useState(false);
  const q = useQuery({ queryKey: ["patients", id], queryFn: () => patients.get(id) });
  const canEdit = !!session && DESK.includes(session.user.role);

  if (q.isPending)
    return (
      <div className="flex flex-col gap-4" role="status" aria-label="Loading patient">
        <Skeleton className="h-9 w-72" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const p = q.data;
  const owes = Number(p.summary.outstanding) > 0;

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4 border-b border-rule pb-5">
        <div>
          <p className="font-mono text-body text-ink-2">{p.mrn}</p>
          <h1 className="mt-1 font-display text-display-s font-medium tracking-tight text-ink">{p.fullName}</h1>
          <p className="mt-1 text-body text-ink-2">
            {ageFrom(p.dateOfBirth)} yrs · {humanize(p.gender)}
            {p.bloodGroup ? ` · ${p.bloodGroup}` : ""} · born {formatDate(p.dateOfBirth)}
          </p>
        </div>
        <div className="flex gap-2">
          {canEdit && (
            <>
              <Button icon={<PencilSimple size={16} aria-hidden />} onClick={() => setEditing(true)}>Edit details</Button>
              <ButtonLink href={`/app/book?patientId=${p.id}`} variant="primary" icon={<CalendarPlus size={16} aria-hidden />}>
                Book a visit
              </ButtonLink>
            </>
          )}
        </div>
      </div>

      {p.allergies.length > 0 && (
        <div role="note" className="mb-6 flex flex-wrap items-center gap-2 rounded-lg bg-oxblood-wash px-4 py-3 text-body text-oxblood">
          <Warning size={18} weight="bold" aria-hidden />
          <span className="font-medium">Allergies:</span>
          {p.allergies.map((a) => (
            <span key={a.allergen} className="inline-flex items-center gap-1">
              {a.allergen}
              <Badge tone={a.severity === "severe" ? "oxblood" : a.severity === "moderate" ? "saffron" : "muted"} className="bg-raised">{humanize(a.severity)}</Badge>
            </span>
          ))}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card>
          <CardHeader title="History" sub="Newest first" />
          <Timeline patientId={id} />
        </Card>

        <div className="flex flex-col gap-6">
          <Card>
            <div className="grid grid-cols-2 gap-5">
              <Stat label="Visits" value={String(p.summary.visits)} />
              <Stat label="Last visit" value={p.summary.lastVisit ? formatDate(p.summary.lastVisit) : "—"} nowrap />
              <Stat label="Billed" value={formatMoney(p.summary.totalBilled)} />
              <div>
                <Eyebrow>Outstanding</Eyebrow>
                <p className={`mt-1 font-mono text-lead font-medium tabular-nums ${owes ? "text-oxblood" : "text-ink"}`}>
                  {formatMoney(p.summary.outstanding)}
                </p>
                {owes && <p className="text-caption text-oxblood">Payment due</p>}
              </div>
            </div>
          </Card>
          <Card>
            <CardHeader title="Contact" />
            <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-2 text-body">
              <dt className="text-ink-3">Mobile</dt><dd className="font-mono text-ink">{p.phone}</dd>
              <dt className="text-ink-3">Email</dt><dd className="break-all text-ink">{p.email ?? "—"}</dd>
              <dt className="text-ink-3">Address</dt>
              <dd className="text-ink">{[p.addressLine, p.city, p.pincode].filter(Boolean).join(", ") || "—"}</dd>
              <dt className="text-ink-3">Emergency</dt>
              <dd className="text-ink">
                {p.emergencyContactName ?? "—"}
                {p.emergencyContactPhone && <span className="ml-1 font-mono text-ink-2">{p.emergencyContactPhone}</span>}
              </dd>
              <dt className="text-ink-3">Registered</dt><dd className="text-ink">{formatDate(p.createdAt)}</dd>
            </dl>
          </Card>
        </div>
      </div>

      <Dialog open={editing} onOpenChange={setEditing} title="Edit patient details" description={`${p.mrn} cannot be changed.`} className="w-[min(680px,calc(100vw-32px))]">
        <PatientForm
          patient={p}
          submitLabel="Save changes"
          onCancel={() => setEditing(false)}
          onSubmit={async (input) => {
            const updated = await patients.update(id, input);
            qc.setQueryData(["patients", id], updated);
            qc.invalidateQueries({ queryKey: ["patients", "search"] });
            toast.success("Details saved");
            setEditing(false);
          }}
        />
      </Dialog>
    </div>
  );
}
