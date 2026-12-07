"use client";
import { UserPlus } from "@phosphor-icons/react";
import { ButtonLink } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/Card";
import { DESK, useSession } from "@/features/auth/useSession";
import { PatientSearch } from "@/features/patients/PatientSearch";

export default function PatientsPage() {
  const { data: s } = useSession();
  const canAdd = !!s && DESK.includes(s.user.role);
  return (
    <>
      <PageHeader
        title="Patients"
        sub="Search by name, MRN or mobile number. Misspelled names still find their match."
        actions={canAdd && <ButtonLink href="/app/patients/new" variant="primary" icon={<UserPlus size={16} aria-hidden />}>Register patient</ButtonLink>}
      />
      <PatientSearch />
    </>
  );
}
