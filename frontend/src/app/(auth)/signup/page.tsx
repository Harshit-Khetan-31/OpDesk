import type { Metadata } from "next";
import { SignupForm } from "@/features/auth/SignupForm";

export const metadata: Metadata = { title: "Open a register" };

export default function SignupPage() {
  return <SignupForm />;
}
