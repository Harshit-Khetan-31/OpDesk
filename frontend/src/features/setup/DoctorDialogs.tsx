"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Field, Input, Select } from "@/components/ui/Field";
import { Skeleton } from "@/components/ui/States";
import { isApiError } from "@/lib/api/client";
import { departments, doctors } from "@/lib/api/endpoints";
import type { Doctor, ScheduleBlock } from "@/lib/api/types";
import { ScheduleEditor, scheduleProblem } from "./ScheduleEditor";

const NEW_DEPT = "__new";

const Schema = z
  .object({
    fullName: z.string().trim().min(2, "Enter the full name").max(120),
    email: z.string().trim().toLowerCase().email("Enter a valid email address"),
    password: z.string().min(8, "Use at least 8 characters").max(72),
    phone: z.string().trim().regex(/^([6-9][0-9]{9})?$/, "Enter a 10-digit mobile number"),
    departmentId: z.string().min(1, "Choose a department"),
    newDepartment: z.string().trim().max(80),
    medicalRegNo: z.string().trim().min(3, "Enter the registration number").max(40),
    qualification: z.string().trim().min(2, "Enter the qualification").max(120),
    consultationFee: z.string().trim().regex(/^\d{1,10}(\.\d{1,2})?$/, "Enter an amount like 500 or 500.00"),
    slotMinutes: z.enum(["10", "15", "20", "30"]),
    roomLabel: z.string().trim().max(40),
    experienceYears: z.string().trim().regex(/^([0-9]|[1-5][0-9]|60)?$/, "Enter whole years, 0 to 60"),
  })
  .refine((v) => v.departmentId !== NEW_DEPT || v.newDepartment.length >= 2, { path: ["newDepartment"], message: "Enter the department name" });
type V = z.infer<typeof Schema>;

const EMPTY: V = {
  fullName: "", email: "", password: "", phone: "", departmentId: "", newDepartment: "", medicalRegNo: "",
  qualification: "", consultationFee: "500", slotMinutes: "15", roomLabel: "", experienceYears: "",
};

export function AddDoctor({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const depts = useQuery({ queryKey: ["departments"], queryFn: () => departments.list(), select: (d) => d.items, enabled: open });
  const [blocks, setBlocks] = useState<ScheduleBlock[]>([]);
  const [schedError, setSchedError] = useState<string | null>(null);
  const { register, handleSubmit, setError, reset, control, setValue, formState } = useForm<V>({ resolver: zodResolver(Schema), defaultValues: EMPTY });
  const { errors, isSubmitting } = formState;
  const deptChoice = useWatch({ control, name: "departmentId" });
  const noDepartments = depts.data?.length === 0;
  const askNewDept = deptChoice === NEW_DEPT || noDepartments;
  // A brand-new clinic has no departments: there is nothing to pick, so the first one is created with the doctor.
  useEffect(() => { if (noDepartments) setValue("departmentId", NEW_DEPT); }, [noDepartments, setValue]);

  function close(o: boolean) {
    if (!o) { reset(EMPTY); setBlocks([]); setSchedError(null); }
    onOpenChange(o);
  }

  async function submit(v: V) {
    const problem = scheduleProblem(blocks);
    setSchedError(problem);
    if (problem) return;
    let departmentId = v.departmentId;
    let step: "department" | "doctor" = "doctor";
    try {
      if (askNewDept) {
        if (v.newDepartment.length < 2) { setError("newDepartment", { message: "Enter the department name" }); return; }
        step = "department";
        departmentId = (await departments.create({ name: v.newDepartment })).id;
        qc.invalidateQueries({ queryKey: ["departments"] });
        step = "doctor";
      }
      const doc = await doctors.create({
        fullName: v.fullName, email: v.email, password: v.password, departmentId,
        medicalRegNo: v.medicalRegNo, qualification: v.qualification, consultationFee: v.consultationFee, slotMinutes: Number(v.slotMinutes),
        ...(v.phone ? { phone: v.phone } : {}),
        ...(v.roomLabel ? { roomLabel: v.roomLabel } : {}),
        ...(v.experienceYears ? { experienceYears: Number(v.experienceYears) } : {}),
      });
      qc.invalidateQueries({ queryKey: ["doctors"] });
      if (blocks.length) {
        try {
          await doctors.setSchedule(doc.id, blocks);
        } catch {
          toast.error(`${doc.fullName} was added, but the schedule was not saved. Use Edit schedule on their card.`);
          close(false);
          return;
        }
        qc.invalidateQueries({ queryKey: ["doctors"] });
        qc.invalidateQueries({ queryKey: ["slots"] });
      }
      toast.success(blocks.length ? `${doc.fullName} added with a weekly schedule` : `${doc.fullName} added. Set a schedule so booking offers times.`);
      close(false);
    } catch (e) {
      if (isApiError(e, "conflict")) setError("root", { message: step === "department" ? "That department already exists. Pick it from the list." : "That email or registration number is already in use in this clinic." });
      else if (isApiError(e) && e.fields) for (const [k, m] of Object.entries(e.fields)) setError(k as keyof V, { message: m });
      else setError("root", { message: isApiError(e) ? e.message : "Couldn't add the doctor." });
    }
  }

  return (
    <Dialog open={open} onOpenChange={close} title="Add a doctor" className="w-[min(720px,calc(100vw-32px))]"
      description="Creates the doctor's sign-in and their record together. Without a weekly schedule, booking has no free times for them.">
      <form onSubmit={handleSubmit(submit)} noValidate className="flex flex-col gap-6">
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-3 text-caption font-medium tracking-[0.1em] text-ink-3 uppercase">Sign-in</legend>
          <Field label="Full name" htmlFor="d-name" error={errors.fullName?.message} className="sm:col-span-2"><Input id="d-name" autoComplete="off" {...register("fullName")} /></Field>
          <Field label="Email" htmlFor="d-email" error={errors.email?.message}><Input id="d-email" type="email" autoComplete="off" {...register("email")} /></Field>
          <Field label="Password" htmlFor="d-pw" error={errors.password?.message} hint="At least 8 characters"><Input id="d-pw" type="password" autoComplete="new-password" {...register("password")} /></Field>
          <Field label="Mobile" htmlFor="d-phone" optional error={errors.phone?.message}><Input id="d-phone" className="font-mono" inputMode="numeric" {...register("phone")} /></Field>
        </fieldset>

        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-3 text-caption font-medium tracking-[0.1em] text-ink-3 uppercase">Practice</legend>
          {depts.isPending ? <Skeleton className="h-16" /> : noDepartments ? null : (
            <Field label="Department" htmlFor="d-dept" error={errors.departmentId?.message}>
              <Select id="d-dept" {...register("departmentId")}>
                <option value="">Choose a department</option>
                {depts.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                <option value={NEW_DEPT}>Add a new department…</option>
              </Select>
            </Field>
          )}
          {askNewDept && (
            <Field label={noDepartments ? "Department" : "New department name"} htmlFor="d-newdept" hint={noDepartments ? "The clinic has none yet. This is created with the doctor." : undefined} error={errors.newDepartment?.message}><Input id="d-newdept" placeholder="General Medicine" {...register("newDepartment")} /></Field>
          )}
          <Field label="Registration number" htmlFor="d-reg" error={errors.medicalRegNo?.message} hint="Medical council number"><Input id="d-reg" className="font-mono" {...register("medicalRegNo")} /></Field>
          <Field label="Qualification" htmlFor="d-qual" error={errors.qualification?.message}><Input id="d-qual" placeholder="MBBS, MD" {...register("qualification")} /></Field>
          <Field label="Consultation fee (₹)" htmlFor="d-fee" error={errors.consultationFee?.message}><Input id="d-fee" className="font-mono" inputMode="decimal" {...register("consultationFee")} /></Field>
          <Field label="Time per patient" htmlFor="d-slot">
            <Select id="d-slot" {...register("slotMinutes")}>
              {["10", "15", "20", "30"].map((m) => <option key={m} value={m}>{m} minutes</option>)}
            </Select>
          </Field>
          <Field label="Room" htmlFor="d-room" optional error={errors.roomLabel?.message}><Input id="d-room" placeholder="Room 1" {...register("roomLabel")} /></Field>
          <Field label="Years of experience" htmlFor="d-exp" optional error={errors.experienceYears?.message}><Input id="d-exp" className="font-mono" inputMode="numeric" {...register("experienceYears")} /></Field>
        </fieldset>

        <fieldset>
          <legend className="mb-1 text-caption font-medium tracking-[0.1em] text-ink-3 uppercase">Weekly schedule</legend>
          <p className="mb-3 text-body text-ink-2">Patients can be booked only inside these sessions. You can change them later.</p>
          <ScheduleEditor value={blocks} onChange={(b) => { setBlocks(b); setSchedError(null); }} disabled={isSubmitting} />
          {schedError && <p role="alert" className="mt-2 text-caption text-oxblood">{schedError}</p>}
        </fieldset>

        {errors.root?.message && <p role="alert" className="rounded-sm bg-oxblood-wash px-3 py-2 text-body text-oxblood">{errors.root.message}</p>}
        <div className="flex justify-end gap-2 border-t border-rule pt-4">
          <Button variant="ghost" onClick={() => close(false)}>Cancel</Button>
          <Button type="submit" variant="primary" loading={isSubmitting}>Add doctor</Button>
        </div>
      </form>
    </Dialog>
  );
}

export function EditSchedule({ doctor, onClose }: { doctor: Doctor | null; onClose: () => void }) {
  return (
    <Dialog open={!!doctor} onOpenChange={(o) => !o && onClose()} title={`Weekly schedule${doctor ? ` · ${doctor.fullName}` : ""}`}
      description="Saving replaces the whole week. Visits already booked are not cancelled."
      className="w-[min(720px,calc(100vw-32px))]">
      {doctor && <EditScheduleBody key={doctor.id} doctor={doctor} onClose={onClose} />}
    </Dialog>
  );
}

function EditScheduleBody({ doctor, onClose }: { doctor: Doctor; onClose: () => void }) {
  const qc = useQueryClient();
  const [blocks, setBlocks] = useState<ScheduleBlock[]>(() => doctor.schedule.map((b) => ({ weekday: b.weekday, startTime: b.startTime.slice(0, 5), endTime: b.endTime.slice(0, 5) })));
  const [error, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    const problem = scheduleProblem(blocks);
    if (problem) { setErr(problem); return; }
    setBusy(true);
    try {
      await doctors.setSchedule(doctor.id, blocks);
      qc.invalidateQueries({ queryKey: ["doctors"] });
      qc.invalidateQueries({ queryKey: ["slots"] });
      toast.success(`Schedule saved for ${doctor.fullName}`);
      onClose();
    } catch (e) {
      setErr(isApiError(e, "conflict") ? "Two sessions overlap. Fix them and save again." : isApiError(e) ? e.message : "Couldn't save the schedule.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-col gap-4">
      <ScheduleEditor value={blocks} onChange={(b) => { setBlocks(b); setErr(null); }} disabled={busy} />
      {error && <p role="alert" className="rounded-sm bg-oxblood-wash px-3 py-2 text-body text-oxblood">{error}</p>}
      <div className="flex justify-end gap-2 border-t border-rule pt-4">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" loading={busy} onClick={save}>Save schedule</Button>
      </div>
    </div>
  );
}
