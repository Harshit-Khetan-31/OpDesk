// The token ticket (design skill §4.1): perforated edges, "Token" caption, big serif number.
import { cn } from "@/lib/cn";

export function Ticket({
  token,
  caption = "Token",
  meta,
  size = "lg",
  className,
}: {
  token: number | string;
  caption?: string;
  meta?: string;
  size?: "md" | "lg";
  className?: string;
}) {
  return (
    <div className={cn("ticket-perforated inline-flex flex-col items-center px-7 py-3 shadow-hair", className)}>
      <span className="text-caption tracking-[0.12em] text-ink-3 uppercase">{caption}</span>
      <span
        className={cn(
          "font-display leading-none font-semibold text-ink tabular-nums",
          size === "lg" ? "text-display-l" : "text-display-s",
        )}
      >
        {token}
      </span>
      {meta && <span className="mt-1 text-caption text-ink-2">{meta}</span>}
    </div>
  );
}
