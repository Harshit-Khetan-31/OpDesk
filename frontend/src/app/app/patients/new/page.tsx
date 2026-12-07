"use client";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { PageHeader } from "@/components/ui/Card";
import { PatientForm } from "@/features/patients/PatientForm";
import { patients } from "@/lib/api/endpoints";

export default function NewPatientPage() {
  const router = useRouter();
  const qc = useQueryClient();
  return (
    <>
      <PageHeader title="Register patient" sub="The MRN is assigned automatically when you save." />
      <PatientForm
        submitLabel="Register patient"
        onCancel={() => router.back()}
        onSubmit={async (input) => {
          const p = await patients.create(input);
          qc.invalidateQueries({ queryKey: ["patients", "search"] });
          toast.success(`Registered ${p.fullName} · ${p.mrn}`);
          router.push(`/app/patients/${p.id}`);
        }}
      />
    </>
  );
}
