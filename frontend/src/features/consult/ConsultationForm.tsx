"use client";
import { Trash } from "@phosphor-icons/react";
import { useQueryClient } from "@tanstack/react-query";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, Eyebrow } from "@/components/ui/Card";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { isApiError } from "@/lib/api/client";
import { catalog, consultations } from "@/lib/api/endpoints";
import type { ConsultationView, Timing } from "@/lib/api/types";
import { formatDate, formatMoney } from "@/lib/format";
import { IcdPicker, MedicinePicker } from "./pickers";

const PATTERNS = ["1-0-0", "0-1-0", "0-0-1", "1-0-1", "1-1-1", "0-1-1"];
const TIMING: Record<Timing, string> = { after_food: "After food", before_food: "Before food", any: "Any time" };

interface RxRow { medicineId: string; medicine: string; dose: string; frequency: string; durationDays: string; timing: Timing; instructions: string }
const num = (s: string) => (s.trim() === "" ? null : Number(s));

/** The register page of a visit. `canWrite` is true only for the visit's doctor while the patient is in consultation. */
export function ConsultationForm({ view, canWrite, onCompleted }: { view: ConsultationView; canWrite: boolean; onCompleted: (r: { invoiceId: string; invoiceNo: string; total: string }) => void }) {
  const qc = useQueryClient();
  const c = view.consultation;
  const v = c?.vitals;
  const [complaint, setComplaint] = useState(c?.chiefComplaint ?? view.appointment.reason ?? "");
  const [notes, setNotes] = useState(c?.notes ?? "");
  const [vit, setVit] = useState({
    bpSystolic: v?.bpSystolic?.toString() ?? "", bpDiastolic: v?.bpDiastolic?.toString() ?? "", pulse: v?.pulse?.toString() ?? "",
    temperatureC: v?.temperatureC?.toString() ?? "", weightKg: v?.weightKg?.toString() ?? "", spo2: v?.spo2?.toString() ?? "",
  });
  const [followUp, setFollowUp] = useState(c?.followUpDate ?? "");
  const [dx, setDx] = useState(c?.diagnoses ?? []);
  const [advice, setAdvice] = useState(c?.prescription?.advice ?? "");
  const [rx, setRx] = useState<RxRow[]>(
    (c?.prescription?.items ?? []).map((i) => ({ medicineId: i.medicineId, medicine: i.medicine, dose: i.dose, frequency: i.frequency, durationDays: String(i.durationDays), timing: i.timing, instructions: i.instructions ?? "" })),
  );
  const [newTests, setNewTests] = useState<string[]>([]);
  const [busy, setBusy] = useState<"save" | "complete" | null>(null);
  const [error, setError] = useState<{ message: string; fields?: Record<string, string> } | null>(null);

  const tests = useQuery({ queryKey: ["lab-tests"], queryFn: () => catalog.labTests(), select: (d) => d.items });
  const ordered = new Set((c?.labOrders ?? []).flatMap((o) => o.items.map((i) => i.labTestId)));
  const aid = view.appointment.id;
  const fe = (k: string) => error?.fields?.[k];

  /** Saves the consultation, the prescription and any newly chosen lab tests, in that order. Returns the consultation id. */
  async function persist(): Promise<string> {
    const saved = await consultations.save(aid, {
      chiefComplaint: complaint.trim(),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      vitals: {
        bpSystolic: num(vit.bpSystolic), bpDiastolic: num(vit.bpDiastolic), pulse: num(vit.pulse),
        temperatureC: num(vit.temperatureC), weightKg: num(vit.weightKg), spo2: num(vit.spo2),
      },
      diagnoses: dx.map((d) => ({ icdCode: d.icdCode, isPrimary: d.isPrimary })),
      ...(followUp ? { followUpDate: followUp } : {}),
    });
    if (rx.length > 0 || advice.trim() || c?.prescription) {
      await consultations.prescription(saved.id, {
        ...(advice.trim() ? { advice: advice.trim() } : {}),
        items: rx.map((r) => ({
          medicineId: r.medicineId, dose: r.dose.trim(), frequency: r.frequency, durationDays: Number(r.durationDays) || 0,
          timing: r.timing, ...(r.instructions.trim() ? { instructions: r.instructions.trim() } : {}),
        })),
      });
    }
    if (newTests.length > 0) {
      await consultations.labOrder(saved.id, newTests);
      setNewTests([]);
    }
    return saved.id;
  }

  async function run(kind: "save" | "complete") {
    setBusy(kind);
    setError(null);
    try {
      const id = await persist();
      if (kind === "complete") {
        const r = await consultations.complete(id);
        onCompleted({ invoiceId: r.invoiceId, invoiceNo: r.invoiceNo, total: r.total });
        toast.success(`Visit completed · ${r.invoiceNo}`);
      } else toast.success("Consultation saved");
      await qc.invalidateQueries({ queryKey: ["consultation", aid] });
      qc.invalidateQueries({ queryKey: ["appointments"] });
    } catch (e) {
      setError(isApiError(e) ? { message: e.message, ...(e.fields ? { fields: e.fields } : {}) } : { message: "Something went wrong. Try again." });
    } finally {
      setBusy(null);
    }
  }

  const ro = !canWrite;
  const inp = { disabled: ro } as const;
  const vitalField = (key: keyof typeof vit, label: string, unit: string, extra?: React.ComponentProps<typeof Input>) => (
    <Field label={label} htmlFor={`v-${key}`}>
      <div className="relative">
        <Input id={`v-${key}`} inputMode="decimal" className="pr-10 font-mono" value={vit[key]} onChange={(e) => setVit({ ...vit, [key]: e.target.value })} {...inp} {...extra} />
        <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-caption text-ink-3">{unit}</span>
      </div>
    </Field>
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="flex flex-col gap-6 pb-24">
        {ro && (
          <p role="note" className="rounded-sm bg-sunk px-4 py-3 text-body text-ink-2">
            {view.appointment.status === "completed" ? "This visit is completed. The record is read-only." : "Only the visit's doctor can write this record, and only while the patient is in consultation."}
          </p>
        )}

        <Card>
          <h2 className="mb-4 text-title font-medium text-ink">Complaint</h2>
          <div className="grid gap-4">
            <Field label="Chief complaint" htmlFor="complaint" error={fe("chiefComplaint")}>
              <Input id="complaint" value={complaint} onChange={(e) => setComplaint(e.target.value)} {...inp} />
            </Field>
            <Field label="Examination notes" htmlFor="notes" optional>
              <Textarea id="notes" value={notes} onChange={(e) => setNotes(e.target.value)} {...inp} />
            </Field>
          </div>
        </Card>

        <Card>
          <h2 className="mb-4 text-title font-medium text-ink">Vitals</h2>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            {vitalField("bpSystolic", "BP systolic", "mmHg")}
            {vitalField("bpDiastolic", "BP diastolic", "mmHg")}
            {vitalField("pulse", "Pulse", "/min")}
            {vitalField("temperatureC", "Temperature", "°C")}
            {vitalField("weightKg", "Weight", "kg")}
            {vitalField("spo2", "SpO₂", "%")}
          </div>
          {(fe("bpSystolic") || fe("temperatureC") || fe("spo2") || fe("bpDiastolic") || fe("pulse") || fe("weightKg")) && (
            <p role="alert" className="mt-3 text-caption text-oxblood">{fe("bpSystolic") ?? fe("temperatureC") ?? fe("spo2") ?? fe("bpDiastolic") ?? fe("pulse") ?? fe("weightKg")}</p>
          )}
        </Card>

        <Card>
          <h2 className="mb-4 text-title font-medium text-ink">Diagnosis</h2>
          {!ro && <IcdPicker onPick={(i) => setDx((l) => (l.some((d) => d.icdCode === i.code) ? l : [...l, { icdCode: i.code, title: i.title, isPrimary: l.length === 0 }]))} />}
          <ul className="mt-3 divide-y divide-rule">
            {dx.length === 0 && <li className="py-2 text-body text-ink-3">No diagnosis added.</li>}
            {dx.map((d) => (
              <li key={d.icdCode} className="flex items-center gap-3 py-2">
                <input type="radio" name="primary-dx" id={`pdx-${d.icdCode}`} checked={d.isPrimary} disabled={ro}
                  onChange={() => setDx((l) => l.map((x) => ({ ...x, isPrimary: x.icdCode === d.icdCode })))} className="size-4 accent-clay" />
                <label htmlFor={`pdx-${d.icdCode}`} className="flex-1 text-body"><span className="font-mono text-ink-2">{d.icdCode}</span> {d.title}</label>
                {d.isPrimary && <Badge tone="clay">Primary</Badge>}
                {!ro && (
                  <Button size="sm" variant="ghost" aria-label={`Remove ${d.title}`}
                    onClick={() => setDx((l) => { const n = l.filter((x) => x.icdCode !== d.icdCode); if (n.length && !n.some((x) => x.isPrimary)) n[0] = { ...n[0]!, isPrimary: true }; return n; })}>
                    <Trash size={16} aria-hidden />
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {fe("diagnoses") && <p role="alert" className="mt-2 text-caption text-oxblood">{fe("diagnoses")}</p>}
        </Card>

        <Card>
          <h2 className="mb-4 text-title font-medium text-ink">Prescription</h2>
          {!ro && <MedicinePicker onPick={(m) => setRx((l) => [...l, { medicineId: m.id, medicine: `${m.brandName} (${m.genericName} ${m.strength})`, dose: "1 tab", frequency: "1-0-1", durationDays: "5", timing: "after_food", instructions: "" }])} />}
          <ol className="mt-3 flex flex-col gap-3">
            {rx.length === 0 && <li className="text-body text-ink-3">No medicines added.</li>}
            {rx.map((r, i) => (
              <li key={`${r.medicineId}-${i}`} className="rounded-sm border border-rule p-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-body font-medium text-ink"><span className="mr-2 font-mono text-ink-3">{i + 1}</span>{r.medicine}</p>
                  {!ro && <Button size="sm" variant="ghost" aria-label={`Remove ${r.medicine}`} onClick={() => setRx((l) => l.filter((_, j) => j !== i))}><Trash size={16} aria-hidden /></Button>}
                </div>
                <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Field label="Dose" htmlFor={`rx-dose-${i}`}><Input id={`rx-dose-${i}`} value={r.dose} onChange={(e) => setRx((l) => l.map((x, j) => (j === i ? { ...x, dose: e.target.value } : x)))} {...inp} /></Field>
                  <Field label="Morning-noon-night" htmlFor={`rx-freq-${i}`}>
                    <Select id={`rx-freq-${i}`} className="font-mono" value={r.frequency} onChange={(e) => setRx((l) => l.map((x, j) => (j === i ? { ...x, frequency: e.target.value } : x)))} {...inp}>
                      {PATTERNS.map((p) => <option key={p} value={p}>{p}</option>)}
                    </Select>
                  </Field>
                  <Field label="Days" htmlFor={`rx-days-${i}`}><Input id={`rx-days-${i}`} inputMode="numeric" className="font-mono" value={r.durationDays} onChange={(e) => setRx((l) => l.map((x, j) => (j === i ? { ...x, durationDays: e.target.value } : x)))} {...inp} /></Field>
                  <Field label="When" htmlFor={`rx-when-${i}`}>
                    <Select id={`rx-when-${i}`} value={r.timing} onChange={(e) => setRx((l) => l.map((x, j) => (j === i ? { ...x, timing: e.target.value as Timing } : x)))} {...inp}>
                      {(Object.keys(TIMING) as Timing[]).map((t) => <option key={t} value={t}>{TIMING[t]}</option>)}
                    </Select>
                  </Field>
                </div>
              </li>
            ))}
          </ol>
          {fe("items") && <p role="alert" className="mt-2 text-caption text-oxblood">{fe("items")}</p>}
          <div className="mt-4"><Field label="Advice" htmlFor="advice" optional><Textarea id="advice" value={advice} onChange={(e) => setAdvice(e.target.value)} className="min-h-16" {...inp} /></Field></div>
        </Card>

        <Card>
          <h2 className="mb-1 text-title font-medium text-ink">Lab tests</h2>
          <p className="mb-3 text-body text-ink-2">Ordered tests are added to the bill at today&apos;s price.</p>
          {tests.isPending ? <p className="text-body text-ink-3">Loading tests…</p> : tests.isError ? <p className="text-body text-oxblood">Couldn&apos;t load the test list.</p> : (
            <ul className="grid gap-x-6 sm:grid-cols-2">
              {tests.data.map((t) => {
                const already = ordered.has(t.id);
                return (
                  <li key={t.id} className="flex items-center gap-3 border-b border-rule py-2">
                    <input type="checkbox" id={`lt-${t.id}`} className="size-4 accent-clay" disabled={ro || already} checked={already || newTests.includes(t.id)}
                      onChange={(e) => setNewTests((l) => (e.target.checked ? [...l, t.id] : l.filter((x) => x !== t.id)))} />
                    <label htmlFor={`lt-${t.id}`} className="flex-1 text-body">{t.name} <span className="font-mono text-caption text-ink-3">{t.code}</span></label>
                    <span className="font-mono text-caption text-ink-2">{already ? "Ordered" : formatMoney(t.price)}</span>
                  </li>
                );
              })}
            </ul>
          )}
          {fe("labTestIds") && <p role="alert" className="mt-2 text-caption text-oxblood">{fe("labTestIds")}</p>}
          <div className="mt-4 max-w-xs"><Field label="Follow-up date" htmlFor="followup" optional><Input id="followup" type="date" value={followUp} onChange={(e) => setFollowUp(e.target.value)} {...inp} /></Field></div>
        </Card>

        {error && <p role="alert" className="rounded-sm bg-oxblood-wash px-4 py-3 text-body text-oxblood">{error.message}</p>}
      </div>

      <aside className="flex flex-col gap-6 lg:sticky lg:top-6 lg:self-start">
        <Card>
          <Eyebrow>Earlier visits</Eyebrow>
          {view.history.length === 0 ? <p className="mt-2 text-body text-ink-3">First visit at this clinic.</p> : (
            <ul className="mt-3 divide-y divide-rule">
              {view.history.map((h) => (
                <li key={h.appointmentId} className="py-2">
                  <p className="text-body font-medium text-ink">{formatDate(h.visitDate)}</p>
                  <p className="text-caption text-ink-2">{h.doctorName}</p>
                  <p className="mt-1 text-body text-ink-2">{h.chiefComplaint ?? "—"}</p>
                  {h.diagnosis && <p className="text-caption text-ink-3">{h.diagnosis}</p>}
                </li>
              ))}
            </ul>
          )}
          <Link href={`/app/patients/${view.patient.id}`} className="mt-3 inline-block text-body text-tide hover:underline underline-offset-4">Full history</Link>
        </Card>
      </aside>

      {!ro && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-rule bg-paper px-4 py-3 lg:left-60">
          <div className="mx-auto flex max-w-[1440px] items-center justify-end gap-2">
            <Button onClick={() => run("save")} loading={busy === "save"} disabled={busy !== null || complaint.trim().length < 2}>Save</Button>
            <Button variant="primary" onClick={() => run("complete")} loading={busy === "complete"} disabled={busy !== null || complaint.trim().length < 2}>Complete consultation</Button>
          </div>
        </div>
      )}
    </div>
  );
}
