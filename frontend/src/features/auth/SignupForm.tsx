"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { isApiError } from "@/lib/api/client";
import { auth } from "@/lib/api/endpoints";
import { SESSION_KEY } from "./useSession";

// Field rules mirror contracts/API.md "Auth".
const Schema = z.object({
  clinicName: z.string().trim().min(2, "Enter the clinic name").max(120),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]{3,40}$/, "3–40 characters: a–z, 0–9 and dashes"),
  city: z.string().trim().min(2, "Enter the city").max(80),
  state: z.string().trim().min(2, "Enter the state").max(80),
  phone: z
    .string()
    .trim()
    .regex(/^([6-9][0-9]{9})?$/, "Enter a 10-digit mobile number"),
  fullName: z.string().trim().min(2, "Enter your name").max(120),
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  password: z.string().min(8, "Use at least 8 characters").max(72),
});
type Values = z.infer<typeof Schema>;

const slugify = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

export function SignupForm() {
  const router = useRouter();
  const qc = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const { register, handleSubmit, setValue, setError, getValues, formState } = useForm<Values>({
    resolver: zodResolver(Schema),
    defaultValues: { clinicName: "", slug: "", city: "", state: "", phone: "", fullName: "", email: "", password: "" },
  });
  const { errors, isSubmitting, dirtyFields } = formState;

  async function onSubmit(v: Values) {
    setFormError(null);
    try {
      const session = await auth.signup({
        clinic: { name: v.clinicName, slug: v.slug, city: v.city, state: v.state, ...(v.phone ? { phone: v.phone } : {}) },
        owner: { fullName: v.fullName, email: v.email, password: v.password },
      });
      qc.setQueryData(SESSION_KEY, session);
      router.replace("/app");
    } catch (e) {
      if (isApiError(e, "slug_taken")) setError("slug", { message: "Another clinic uses this address. Try another." });
      else if (isApiError(e)) setFormError(e.message);
      else setFormError("Something went wrong. Try again.");
    }
  }

  return (
    <div>
      <h1 className="font-display text-display-m font-medium tracking-tight text-ink">Open a register</h1>
      <p className="mt-2 text-body text-ink-2">Set up your clinic. You become its owner and can add doctors and staff next.</p>
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="mt-8 flex flex-col gap-4">
        <Field label="Clinic name" htmlFor="clinicName" error={errors.clinicName?.message}>
          <Input
            id="clinicName"
            aria-invalid={!!errors.clinicName}
            {...register("clinicName", {
              onChange: (e) => {
                if (!dirtyFields.slug || !getValues("slug")) setValue("slug", slugify(e.target.value));
              },
            })}
          />
        </Field>
        <Field label="Clinic short name" htmlFor="slug" error={errors.slug?.message} hint="Staff type this to sign in">
          <Input id="slug" className="font-mono" aria-invalid={!!errors.slug} {...register("slug")} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="City" htmlFor="city" error={errors.city?.message}>
            <Input id="city" aria-invalid={!!errors.city} {...register("city")} />
          </Field>
          <Field label="State" htmlFor="state" error={errors.state?.message}>
            <Input id="state" aria-invalid={!!errors.state} {...register("state")} />
          </Field>
        </div>
        <Field label="Clinic phone" htmlFor="phone" optional error={errors.phone?.message}>
          <Input id="phone" inputMode="numeric" className="font-mono" aria-invalid={!!errors.phone} {...register("phone")} />
        </Field>
        <div className="my-1 rule-double" />
        <Field label="Your name" htmlFor="fullName" error={errors.fullName?.message}>
          <Input id="fullName" autoComplete="name" aria-invalid={!!errors.fullName} {...register("fullName")} />
        </Field>
        <Field label="Email" htmlFor="email" error={errors.email?.message}>
          <Input id="email" type="email" autoComplete="username" aria-invalid={!!errors.email} {...register("email")} />
        </Field>
        <Field label="Password" htmlFor="password" error={errors.password?.message} hint="At least 8 characters">
          <Input id="password" type="password" autoComplete="new-password" aria-invalid={!!errors.password} {...register("password")} />
        </Field>
        {formError && <p role="alert" className="rounded-sm bg-oxblood-wash px-3 py-2 text-body text-oxblood">{formError}</p>}
        <Button type="submit" variant="primary" size="lg" loading={isSubmitting} className="mt-2 w-full">
          Create clinic
        </Button>
      </form>
      <p className="mt-6 text-body text-ink-2">
        Already registered?{" "}
        <Link href="/login" className="font-medium text-tide underline-offset-4 hover:underline">Sign in</Link>
      </p>
    </div>
  );
}
