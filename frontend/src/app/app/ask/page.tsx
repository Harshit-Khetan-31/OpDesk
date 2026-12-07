"use client";
import { PageHeader } from "@/components/ui/Card";
import { ErrorState } from "@/components/ui/States";
import { AskPage } from "@/features/ask/AskPage";
import { ADMINS, useSession } from "@/features/auth/useSession";

export default function Page() {
  const { data: s } = useSession();
  if (s && !ADMINS.includes(s.user.role)) return <ErrorState title="Ask OPDesk is for owners and admins" error={new Error("Ask the clinic owner for access.")} />;
  return (
    <>
      <PageHeader title="Ask OPDesk" sub="Ask a question about the clinic in plain words. The answer comes from the data, with the query shown." />
      <AskPage />
    </>
  );
}
