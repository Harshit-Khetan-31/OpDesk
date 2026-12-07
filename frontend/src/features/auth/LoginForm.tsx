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

const Schema = z.object({
  clinicSlug: z.string().trim().toLowerCase().min(3, "Enter your clinic's address"),
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  password: z.string().min(1, "Enter your password"),
});
type Values = z.infer<typeof Schema>;

// Seeded demo logins (backend/db/seeds/README.md: fake accounts, password public on purpose).
const DEMO = [
  { label: "Owner", email: "owner@sanjeevani.demo" },
  { label: "Reception", email: "reception1@sanjeevani.demo" },
  { label: "Doctor", email: "doctor1@sanjeevani.demo" },
  { label: "Admin", email: "admin@sanjeevani.demo" },
];

function safeNext(): string {
  const n = new URLSearchParams(window.location.search).get("next");
  return n && n.startsWith("/app") && !n.startsWith("//") ? n : "/app";
}

export function LoginForm() {
  const router = useRouter();
  const qc = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const { register, handleSubmit, setValue, formState } = useForm<Values>({
    resolver: zodResolver(Schema),
    defaultValues: { clinicSlug: "", email: "", password: "" },
  });
  const { errors, isSubmitting } = formState;

  async function onSubmit(v: Values) {
    setFormError(null);
    try {
      const session = await auth.login(v);
      qc.setQueryData(SESSION_KEY, session);
      router.replace(session.user.role === "patient" ? "/app" : safeNext());
    } catch (e) {
      if (isApiError(e, "rate_limited")) setFormError("Too many attempts. Wait a minute, then try again.");
      else if (isApiError(e)) setFormError(e.message);
      else setFormError("Something went wrong. Try again.");
    }
  }

  function fillDemo(email: string) {
    setValue("clinicSlug", "sanjeevani-pune", { shouldValidate: true });
    setValue("email", email, { shouldValidate: true });
    setValue("password", "Demo@1234", { shouldValidate: true });
  }

  return (
    <div>
      <h1 className="font-display text-display-m font-medium tracking-tight text-ink">Open the register</h1>
      <p className="mt-2 text-body text-ink-2">Sign in with your clinic&apos;s short name and your staff email.</p>

      <form onSubmit={handleSubmit(onSubmit)} noValidate className="mt-8 flex flex-col gap-4">
        <Field label="Clinic short name" htmlFor="clinicSlug" error={errors.clinicSlug?.message} hint="The short name you chose at sign-up, e.g. sanjeevani-pune">
          <Input id="clinicSlug" autoComplete="organization" className="font-mono" aria-invalid={!!errors.clinicSlug} {...register("clinicSlug")} />
        </Field>
        <Field label="Email" htmlFor="email" error={errors.email?.message}>
          <Input id="email" type="email" autoComplete="username" aria-invalid={!!errors.email} {...register("email")} />
        </Field>
        <Field label="Password" htmlFor="password" error={errors.password?.message}>
          <Input id="password" type="password" autoComplete="current-password" aria-invalid={!!errors.password} {...register("password")} />
        </Field>
        {formError && (
          <p role="alert" className="rounded-sm bg-oxblood-wash px-3 py-2 text-body text-oxblood">
            {formError}
          </p>
        )}
        <Button type="submit" variant="primary" size="lg" loading={isSubmitting} className="mt-2 w-full">
          Sign in
        </Button>
      </form>

      <div className="mt-8 border-t border-rule pt-5">
        <p className="text-caption font-medium text-ink-2">Demo clinic · Sanjeevani, Pune</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {DEMO.map((d) => (
            <button
              key={d.email}
              type="button"
              onClick={() => fillDemo(d.email)}
              className="h-9 rounded-sm border border-rule bg-raised px-3 text-caption text-ink-2 hover:border-rule-strong hover:text-ink"
            >
              {d.label}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-6 text-body text-ink-2">
        New clinic?{" "}
        <Link href="/signup" className="font-medium text-tide underline-offset-4 hover:underline">
          Open a register for your clinic
        </Link>
      </p>
    </div>
  );
}
