"use client";
import { Plus, Trash } from "@phosphor-icons/react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/Button";
import { Field, Input, Select } from "@/components/ui/Field";
import { isApiError } from "@/lib/api/client";
import type { Patient, PatientInput } from "@/lib/api/types";

// Field rules mirror contracts/API.md "Patients".
const opt = (re: RegExp, msg: string) => z.string().trim().refine((v) => v === "" || re.test(v), msg);
const Schema = z.object({
  fullName: z.string().trim().min(2, "Enter the full name").max(120),
  gender: z.enum(["female", "male", "other", "undisclosed"], { message: "Choose one" }),
  dateOfBirth: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date of birth")
    .refine((d) => d >= "1900-01-01" && d <= new Date().toISOString().slice(0, 10), "Must be between 1900 and today"),
  phone: z.string().trim().regex(/^[6-9][0-9]{9}$/, "Enter a 10-digit mobile number"),
  email: opt(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, "Enter a valid email address"),
  addressLine: z.string().trim().max(200),
  city: z.string().trim().max(120),
  pincode: opt(/^[1-9][0-9]{5}$/, "Enter a 6-digit pincode"),
  bloodGroup: z.string(),
  emergencyContactName: z.string().trim().max(120),
  emergencyContactPhone: opt(/^[6-9][0-9]{9}$/, "Enter a 10-digit mobile number"),
  allergies: z
    .array(
      z.object({
        allergen: z.string().trim().min(1, "Enter the allergen").max(80),
        severity: z.enum(["mild", "moderate", "severe"]),
        notes: z.string().trim().max(200),
      }),
    )
    .max(20)
    .refine((l) => new Set(l.map((a) => a.allergen.toLowerCase())).size === l.length, "Each allergen only once"),
});
type Values = z.infer<typeof Schema>;

const toValues = (p?: Patient): Values => ({
  fullName: p?.fullName ?? "",
  gender: p?.gender ?? ("" as Values["gender"]),
  dateOfBirth: p?.dateOfBirth ?? "",
  phone: p?.phone ?? "",
  email: p?.email ?? "",
  addressLine: p?.addressLine ?? "",
  city: p?.city ?? "",
  pincode: p?.pincode ?? "",
  bloodGroup: p?.bloodGroup ?? "",
  emergencyContactName: p?.emergencyContactName ?? "",
  emergencyContactPhone: p?.emergencyContactPhone ?? "",
  allergies: (p?.allergies ?? []).map((a) => ({ allergen: a.allergen, severity: a.severity, notes: a.notes ?? "" })),
});

/** Empty optional text → null on edit (clears it), left out on create. */
function toInput(v: Values, editing: boolean): PatientInput {
  const o = (s: string) => (s === "" ? (editing ? null : undefined) : s);
  return {
    fullName: v.fullName,
    gender: v.gender,
    dateOfBirth: v.dateOfBirth,
    phone: v.phone,
    email: o(v.email),
    addressLine: o(v.addressLine),
    city: o(v.city),
    pincode: o(v.pincode),
    bloodGroup: (o(v.bloodGroup) as PatientInput["bloodGroup"]) ?? (editing ? null : undefined),
    emergencyContactName: o(v.emergencyContactName),
    emergencyContactPhone: o(v.emergencyContactPhone),
    allergies: v.allergies.map((a) => ({ allergen: a.allergen, severity: a.severity, notes: a.notes || null })),
  };
}

export function PatientForm({
  patient,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  patient?: Patient;
  submitLabel: string;
  onSubmit: (input: PatientInput) => Promise<void>;
  onCancel?: () => void;
}) {
  const [formError, setFormError] = useState<string | null>(null);
  const { register, control, handleSubmit, setError, formState } = useForm<Values>({
    resolver: zodResolver(Schema),
    defaultValues: toValues(patient),
  });
  const { fields, append, remove } = useFieldArray({ control, name: "allergies" });
  const { errors, isSubmitting } = formState;

  async function submit(v: Values) {
    setFormError(null);
    try {
      await onSubmit(toInput(v, !!patient));
    } catch (e) {
      if (isApiError(e) && e.fields) {
        for (const [k, msg] of Object.entries(e.fields)) setError(k as keyof Values, { message: msg });
      }
      setFormError(isApiError(e) ? e.message : "Something went wrong. Try again.");
    }
  }

  const err = (k: keyof Values) => errors[k]?.message as string | undefined;

  return (
    <form onSubmit={handleSubmit(submit)} noValidate className="flex max-w-2xl flex-col gap-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Full name" htmlFor="fullName" error={err("fullName")} className="sm:col-span-2">
          <Input id="fullName" autoComplete="off" aria-invalid={!!errors.fullName} {...register("fullName")} />
        </Field>
        <Field label="Sex" htmlFor="gender" error={err("gender")}>
          <Select id="gender" aria-invalid={!!errors.gender} {...register("gender")}>
            <option value="">Choose…</option>
            <option value="female">Female</option>
            <option value="male">Male</option>
            <option value="other">Other</option>
            <option value="undisclosed">Prefer not to say</option>
          </Select>
        </Field>
        <Field label="Date of birth" htmlFor="dateOfBirth" error={err("dateOfBirth")}>
          <Input id="dateOfBirth" type="date" aria-invalid={!!errors.dateOfBirth} {...register("dateOfBirth")} />
        </Field>
        <Field label="Mobile" htmlFor="phone" error={err("phone")}>
          <Input id="phone" inputMode="numeric" className="font-mono" aria-invalid={!!errors.phone} {...register("phone")} />
        </Field>
        <Field label="Blood group" htmlFor="bloodGroup" optional>
          <Select id="bloodGroup" {...register("bloodGroup")}>
            <option value="">Not known</option>
            {["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map((b) => <option key={b} value={b}>{b}</option>)}
          </Select>
        </Field>
        <Field label="Email" htmlFor="email" optional error={err("email")}>
          <Input id="email" type="email" aria-invalid={!!errors.email} {...register("email")} />
        </Field>
        <Field label="Address" htmlFor="addressLine" optional error={err("addressLine")} className="sm:col-span-2">
          <Input id="addressLine" {...register("addressLine")} />
        </Field>
        <Field label="City" htmlFor="city" optional error={err("city")}>
          <Input id="city" {...register("city")} />
        </Field>
        <Field label="Pincode" htmlFor="pincode" optional error={err("pincode")}>
          <Input id="pincode" inputMode="numeric" className="font-mono" aria-invalid={!!errors.pincode} {...register("pincode")} />
        </Field>
        <Field label="Emergency contact" htmlFor="emergencyContactName" optional error={err("emergencyContactName")}>
          <Input id="emergencyContactName" {...register("emergencyContactName")} />
        </Field>
        <Field label="Emergency mobile" htmlFor="emergencyContactPhone" optional error={err("emergencyContactPhone")}>
          <Input id="emergencyContactPhone" inputMode="numeric" className="font-mono" aria-invalid={!!errors.emergencyContactPhone} {...register("emergencyContactPhone")} />
        </Field>
      </div>

      <fieldset className="flex flex-col gap-3 border-t border-rule pt-4">
        <legend className="sr-only">Allergies</legend>
        <div className="flex items-center justify-between">
          <p className="text-body font-medium text-ink">Allergies</p>
          <Button size="sm" variant="ghost" icon={<Plus size={16} aria-hidden />} onClick={() => append({ allergen: "", severity: "mild", notes: "" })}>
            Add allergy
          </Button>
        </div>
        {fields.length === 0 && <p className="text-body text-ink-3">No known allergies.</p>}
        {fields.map((f, i) => (
          <div key={f.id} className="grid grid-cols-[1fr_8rem_auto] items-end gap-2 sm:grid-cols-[1fr_8rem_1fr_auto]">
            <Field label="Allergen" htmlFor={`al-${i}`} error={errors.allergies?.[i]?.allergen?.message}>
              <Input id={`al-${i}`} aria-invalid={!!errors.allergies?.[i]?.allergen} {...register(`allergies.${i}.allergen`)} />
            </Field>
            <Field label="Severity" htmlFor={`sev-${i}`}>
              <Select id={`sev-${i}`} {...register(`allergies.${i}.severity`)}>
                <option value="mild">Mild</option>
                <option value="moderate">Moderate</option>
                <option value="severe">Severe</option>
              </Select>
            </Field>
            <Field label="Notes" htmlFor={`note-${i}`} optional className="col-span-2 row-start-2 sm:col-span-1 sm:row-start-auto">
              <Input id={`note-${i}`} {...register(`allergies.${i}.notes`)} />
            </Field>
            <Button size="sm" variant="danger" aria-label={`Remove allergy ${i + 1}`} onClick={() => remove(i)} className="mb-0.5">
              <Trash size={16} aria-hidden />
            </Button>
          </div>
        ))}
        {errors.allergies?.root?.message && <p className="text-caption text-oxblood">{errors.allergies.root.message}</p>}
        {typeof errors.allergies?.message === "string" && <p className="text-caption text-oxblood">{errors.allergies.message}</p>}
      </fieldset>

      {formError && <p role="alert" className="rounded-sm bg-oxblood-wash px-3 py-2 text-body text-oxblood">{formError}</p>}
      <div className="flex gap-2 border-t border-rule pt-4">
        <Button type="submit" variant="primary" loading={isSubmitting}>{submitLabel}</Button>
        {onCancel && <Button variant="ghost" onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  );
}
