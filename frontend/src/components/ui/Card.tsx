import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cn("rounded-lg bg-raised p-5 shadow-hair", className)}>{children}</section>;
}

export function CardHeader({ title, action, sub }: { title: ReactNode; action?: ReactNode; sub?: ReactNode }) {
  return (
    <header className="mb-4 flex items-start justify-between gap-4">
      <div>
        <h2 className="text-title font-medium text-ink">{title}</h2>
        {sub && <p className="mt-0.5 text-body text-ink-3">{sub}</p>}
      </div>
      {action}
    </header>
  );
}

/** Small caption label ("SPECIMEN", table headers). The only place uppercase is allowed. */
export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("text-caption font-medium tracking-[0.12em] text-ink-3 uppercase", className)}>{children}</p>;
}

/** Page title block used on every app page. */
export function PageHeader({ title, sub, actions }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-4">
      <div>
        <h1 className="font-display text-display-s font-medium tracking-tight text-ink">{title}</h1>
        {sub && <p className="mt-1 text-body text-ink-2">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
