import Link from "next/link";
import type { ReactNode } from "react";
import { Seal, Wordmark } from "@/components/brand/Seal";
import { Ticket } from "@/components/brand/Ticket";

// Login and sign-up: form on the left, the register seal on the right (paper grain on, design skill §4.5).
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="paper-grain grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex flex-col px-6 py-6 md:px-12">
        <Link href="/" className="w-fit">
          <Wordmark />
        </Link>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">{children}</div>
        <p className="text-caption text-ink-3">Your clinic&apos;s records stay in your clinic&apos;s register. Every query is fenced to one clinic by the database.</p>
      </div>
      <div className="register-grid relative hidden items-center justify-center overflow-hidden border-l border-rule bg-sunk lg:flex">
        <Seal className="w-[min(440px,70%)] text-tide" />
        <Ticket token={14} meta="Dr. Kavya Mehta · Room 2" className="absolute right-12 bottom-14 rotate-[-4deg]" />
      </div>
    </div>
  );
}
