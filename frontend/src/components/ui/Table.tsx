import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

/** Ledger table (design skill §4.3): hairlines only, sunk caption header, numbers right-aligned by the caller. */
export function Table({ className, ...rest }: ComponentProps<"table">) {
  return (
    <div className="overflow-x-auto rounded-lg bg-raised shadow-hair">
      <table className={cn("w-full border-collapse text-table", className)} {...rest} />
    </div>
  );
}
export function Th({ className, ...rest }: ComponentProps<"th">) {
  return (
    <th
      scope="col"
      className={cn(
        "sticky top-0 h-9 border-b border-rule bg-sunk px-3 text-left text-caption font-medium tracking-[0.08em] whitespace-nowrap text-ink-2 uppercase",
        className,
      )}
      {...rest}
    />
  );
}
export function Td({ className, ...rest }: ComponentProps<"td">) {
  return <td className={cn("h-10 border-b border-rule px-3 align-middle text-ink", className)} {...rest} />;
}
export function Tr({ className, ...rest }: ComponentProps<"tr">) {
  return <tr className={cn("transition-colors duration-(--duration-fast) last:[&>td]:border-b-0 hover:bg-sunk/60", className)} {...rest} />;
}
