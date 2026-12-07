import { PageHeader } from "@/components/ui/Card";
import { DoctorsList } from "@/features/setup/DoctorsList";

export default function DoctorsPage() {
  return (
    <>
      <PageHeader title="Doctors" sub="Who sees patients when. Booking uses these sessions to offer free times." />
      <DoctorsList />
    </>
  );
}
