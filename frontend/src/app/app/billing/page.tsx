"use client";
import { ErrorState } from "@/components/ui/States";
import { PageHeader } from "@/components/ui/Card";
import { DESK, useSession } from "@/features/auth/useSession";
import { BillingList } from "@/features/billing/BillingList";

export default function BillingPage() {
  const { data: s } = useSession();
  if (s && !DESK.includes(s.user.role)) return <ErrorState title="Billing is for the front desk" error={new Error("Only the owner, admins and reception can see invoices.")} />;
  return (
    <>
      <PageHeader title="Billing" sub="Invoices from completed consultations. Open one to record a payment or print it." />
      <BillingList />
    </>
  );
}
