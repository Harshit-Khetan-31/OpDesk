// The token ticket (design skill §4.1): perforated edges, "Token" caption, big serif number.
// `size="xl"` is for the TV queue board only (read from across a waiting room). `tone="current"` marks the token
// being served: clay-wash ground with clay-deep labels (an approved pair; ink-3 is not allowed on a wash).
import { cn } from "@/lib/cn";

export function Ticket({
  token,
  caption = "Token",
  meta,
  size = "lg",
  tone = "plain",
  className,
}: {
  token: number | string;
  caption?: string;
  meta?: string;
  size?: "md" | "lg" | "xl";
  tone?: "plain" | "current";
  className?: string;
}) {
  const current = tone === "current";
  return (
    <div
      className={cn(
        "ticket-perforated inline-flex flex-col items-center shadow-hair",
        size === "xl" ? "px-12 py-6" : "px-7 py-3",
        current && "bg-clay-wash",
        className,
      )}
    >
      <span
        className={cn(
          "tracking-[0.12em] uppercase",
          size === "xl" ? "text-lead" : "text-caption",
          current ? "text-clay-deep" : "text-ink-3",
        )}
      >
        {caption}
      </span>
      <span
        className={cn(
          "font-display leading-none font-semibold tabular-nums",
          current ? "text-clay-deep" : "text-ink",
          size === "xl" ? "my-1 text-display-xl" : size === "lg" ? "text-display-l" : "text-display-s",
        )}
      >
        {token}
      </span>
      {meta && (
        <span className={cn("mt-1", size === "xl" ? "text-title" : "text-caption", current ? "text-clay-deep" : "text-ink-2")}>
          {meta}
        </span>
      )}
    </div>
  );
}
