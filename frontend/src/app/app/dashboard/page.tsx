"use client";
import { PageHeader } from "@/components/ui/Card";
import { ErrorState } from "@/components/ui/States";
import { ADMINS, useSession } from "@/features/auth/useSession";
import { Dashboard } from "@/features/analytics/Dashboard";

export default function DashboardPage() {
  const { data: s } = useSession();
  if (s && !ADMINS.includes(s.user.role)) return <ErrorState title="The dashboard is for owners and admins" error={new Error("Ask the clinic owner for access.")} />;
  return (
    <>
      <PageHeader title="Dashboard" sub="How the clinic is doing: money, visits, no-shows, beds and dues." />
      <Dashboard />
    </>
  );
}
