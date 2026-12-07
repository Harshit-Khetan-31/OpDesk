import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { humanize } from "@/lib/format";

export type Tone = "tide" | "saffron" | "clay" | "moss" | "muted" | "oxblood";
const tones: Record<Tone, string> = {
  tide: "bg-tide-wash text-tide",
  saffron: "bg-saffron-wash text-saffron-text",
  clay: "bg-clay-wash text-clay-deep",
  moss: "bg-moss-wash text-moss",
  muted: "bg-sunk text-ink-2",
  oxblood: "bg-oxblood-wash text-oxblood",
};

export function Badge({ tone = "muted", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center gap-1 rounded-full px-2 text-caption font-medium whitespace-nowrap transition-colors duration-(--duration-fast)",
        tones[tone],
        className,
      )}
    >
      <span aria-hidden className="size-1.5 rounded-full bg-current opacity-80" />
      {children}
    </span>
  );
}

const STATUS_TONE: Record<string, Tone> = {
  booked: "tide",
  checked_in: "saffron",
  in_consultation: "clay",
  completed: "moss",
  cancelled: "muted",
  no_show: "oxblood",
  paid: "moss",
  partially_paid: "saffron",
  issued: "tide",
  draft: "muted",
  void: "muted",
  resulted: "moss",
  ordered: "tide",
  sample_collected: "saffron",
  admitted: "clay",
  discharged: "muted",
};

/** Status words come straight from the API enums: wash + text + the word, never colour alone. */
export function StatusBadge({ status, className }: { status: string; className?: string }) {
  return (
    <Badge tone={STATUS_TONE[status] ?? "muted"} className={className}>
      {humanize(status)}
    </Badge>
  );
}
