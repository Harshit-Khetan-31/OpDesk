"use client";
import { useState } from "react";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { canActOn, useSession } from "@/features/auth/useSession";
import type { Appointment, AppointmentStatus } from "@/lib/api/types";
import { actionsFor, useSetStatus } from "./hooks";

// Moves that cannot be undone (cancelled and no_show are final states) ask once before they happen.
const CONFIRM: Partial<Record<AppointmentStatus, { title: string; verb: string }>> = {
  cancelled: { title: "Cancel this visit?", verb: "Cancel visit" },
  no_show: { title: "Mark as no-show?", verb: "Mark no-show" },
};

export function RowActions({ a, only }: { a: Appointment; only?: "primary" }) {
  const { data: session } = useSession();
  const m = useSetStatus();
  const [pending, setPending] = useState<AppointmentStatus | null>(null);
  // A doctor sees the whole clinic's day but may act only on its own visits (the API returns 404 for the rest).
  if (!canActOn(session, a.doctor.id)) return null;
  const acts = actionsFor(a.status).filter((x) => !only || x.variant === only);
  if (a.status === "in_consultation" || a.status === "completed") {
    return (
      <div className="flex justify-end">
        <ButtonLink href={`/app/consult/${a.id}`} size="sm" variant={a.status === "in_consultation" ? "primary" : "secondary"}>
          {a.status === "in_consultation" ? "Open consultation" : "View record"}
        </ButtonLink>
      </div>
    );
  }
  if (acts.length === 0) return null;
  const confirm = pending ? CONFIRM[pending] : undefined;
  return (
    <div className="flex items-center justify-end gap-1">
      {acts.map((x) => (
        <Button
          key={x.status}
          size="sm"
          variant={x.variant === "primary" ? "secondary" : x.variant}
          loading={m.isPending && m.variables?.id === a.id && m.variables.status === x.status}
          disabled={m.isPending}
          aria-label={`${x.label}: token ${a.tokenNo}, ${a.patient.fullName}`}
          onClick={() => (CONFIRM[x.status] ? setPending(x.status) : m.mutate({ id: a.id, status: x.status }))}
        >
          {x.label}
        </Button>
      ))}
      <Dialog
        open={!!confirm}
        onOpenChange={(o) => !o && setPending(null)}
        title={confirm?.title ?? ""}
        description={`Token ${a.tokenNo} · ${a.patient.fullName}. This frees the slot and cannot be undone.`}
        className="w-[min(420px,calc(100vw-32px))]"
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setPending(null)}>Keep visit</Button>
          <Button
            variant="danger"
            onClick={() => {
              if (pending) m.mutate({ id: a.id, status: pending });
              setPending(null);
            }}
          >
            {confirm?.verb}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
