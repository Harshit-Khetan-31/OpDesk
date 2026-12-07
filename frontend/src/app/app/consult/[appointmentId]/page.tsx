import { ConsultScreen } from "@/features/consult/ConsultScreen";

export default async function ConsultPage({ params }: { params: Promise<{ appointmentId: string }> }) {
  const { appointmentId } = await params;
  return <ConsultScreen appointmentId={appointmentId} />;
}
