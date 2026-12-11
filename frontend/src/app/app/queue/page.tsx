import { redirect } from "next/navigation";

// The reception queue lives on Today (/app): per-doctor lanes with check-in, call next and no-show, kept live
// by the queue stream. /app/queue is kept as an address for it; the TV board is /app/queue/board.
export default function QueuePage() {
  redirect("/app");
}
