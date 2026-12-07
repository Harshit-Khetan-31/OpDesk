"use client";
import Link from "next/link";
import { useSession } from "@/features/auth/useSession";

/** Filled in by T6.2 (row counts, views, triggers and the live demos). Owners of the demo clinic see it after sign-in. */
export function LiveSection() {
  const { data: s } = useSession();
  if (!s || s.user.role !== "owner")
    return (
      <p>
        The row counts, the SQL of every view, trigger and function, and the live demos (parallel bookings, a rolled-back transaction, an index before and after,
        and row-level security) run against the demo database for the clinic owner.{" "}
        <Link href="/login" className="font-medium text-tide underline-offset-4 hover:underline">Sign in as the owner</Link> to run them.
      </p>
    );
  return <p>The live demos are being connected to the database.</p>;
}
