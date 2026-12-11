import type { Metadata } from "next";
import { QueueBoard } from "@/features/queue/QueueBoard";

// Rendered in the browser after the session check (like the rest of /app), so skip instant-navigation validation.
export const instant = false;

export const metadata: Metadata = { title: "Queue board" };

/** The waiting-room TV: full screen, no app chrome (StaffGuard renders it without the shell). */
export default function QueueBoardPage() {
  return <QueueBoard />;
}
