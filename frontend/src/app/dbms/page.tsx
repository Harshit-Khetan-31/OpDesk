import type { Metadata } from "next";
import { DbmsPage } from "@/features/dbms/DbmsPage";

export const metadata: Metadata = { title: "Under the hood" };

export default function Page() {
  return <DbmsPage />;
}
