"use client";
import { cn } from "@/lib/cn";
import type { StreamState } from "./useQueueStream";

const TEXT: Record<StreamState, string> = { connecting: "Connecting", live: "Live", reconnecting: "Reconnecting" };

/** The one allowed loop: a 1 px "live" dot (design skill §5). It stops under reduced motion. */
export function StreamBadge({ state }: { state: StreamState }) {
  return (
    <span role="status" className="inline-flex items-center gap-1.5 text-caption text-ink-2">
      <span
        aria-hidden
        className={cn(
          "size-1.5 rounded-full",
          state === "live" ? "bg-moss motion-safe:animate-pulse" : state === "reconnecting" ? "bg-saffron" : "bg-ink-3",
        )}
      />
      {TEXT[state]}
    </span>
  );
}
