"use client";
import { Suspense } from "react";
import { PageHeader } from "@/components/ui/Card";
import { Skeleton } from "@/components/ui/States";
import { BookingFlow } from "@/features/appointments/BookingFlow";
import { useSession } from "@/features/auth/useSession";

export default function BookPage() {
  const { data: s } = useSession();
  return (
    <>
      <PageHeader title="Book a visit" sub="Pick the patient, the doctor and a free time. The token is issued when you confirm." />
      <Suspense fallback={<Skeleton className="h-64 w-full max-w-5xl" />}>
        <BookingFlow tz={s?.clinic.timezone} />
      </Suspense>
    </>
  );
}
