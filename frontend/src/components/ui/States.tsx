"use client";
import { ArrowClockwise } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Button } from "./Button";

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("skeleton h-4", className)} />;
}

/** Ledger-shaped loading placeholder. */
export function SkeletonRows({ rows = 6, cols = 4 }: { rows?: number; cols?: number }) {
  return (
    <div role="status" aria-label="Loading" className="divide-y divide-rule">
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex h-10 items-center gap-6 px-3">
          {Array.from({ length: cols }, (_, c) => (
            <Skeleton key={c} className={c === 0 ? "w-24" : c === 1 ? "w-48" : "w-20"} />
          ))}
        </div>
      ))}
    </div>
  );
}

/** A hand-drawn style empty register page (ink-3 strokes, no fills). */
function EmptyArt() {
  return (
    <svg width="72" height="56" viewBox="0 0 72 56" fill="none" aria-hidden className="text-ink-3">
      <path d="M6 6h46l14 14v30H6z" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" />
      <path d="M52 6v14h14" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" />
      <path d="M16 6v44" stroke="currentColor" strokeWidth="1" strokeDasharray="2 3" />
      <path d="M22 26h30M22 33h24M22 40h18" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
    </svg>
  );
}

export function EmptyState({ title, children, action, className }: { title: string; children?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center gap-3 px-6 py-12 text-center", className)}>
      <EmptyArt />
      <p className="text-lead font-medium text-ink">{title}</p>
      {children && <p className="max-w-sm text-body text-ink-2">{children}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ error, onRetry, className, title = "Couldn't load this" }: { error: unknown; onRetry?: () => void; className?: string; title?: string }) {
  const message = error instanceof Error ? error.message : "Something went wrong.";
  return (
    <div role="alert" className={cn("flex flex-col items-center gap-3 px-6 py-12 text-center", className)}>
      <p className="font-display text-title text-oxblood">{title}</p>
      <p className="max-w-sm text-body text-ink-2">{message}</p>
      {onRetry && (
        <Button size="sm" onClick={onRetry} icon={<ArrowClockwise size={16} aria-hidden />}>
          Retry
        </Button>
      )}
    </div>
  );
}
