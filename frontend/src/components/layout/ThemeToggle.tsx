"use client";

import { Moon, Sun } from "@phosphor-icons/react";
import { useSyncExternalStore } from "react";
import { cn } from "@/lib/cn";

import { THEME_KEY as KEY } from "@/lib/theme";

function subscribe(onChange: () => void) {
  const obs = new MutationObserver(onChange);
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => obs.disconnect();
}

/** Day register ↔ Night shift. The choice is remembered in localStorage. */
export function ThemeToggle({ compact = false, className }: { compact?: boolean; className?: string }) {
  // The <html> class is the source of truth (the boot script sets it before paint), so read it as an external store.
  const dark = useSyncExternalStore(subscribe, () => document.documentElement.classList.contains("dark"), () => false);

  function toggle() {
    const next = !document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem(KEY, next ? "dark" : "light");
    } catch {
      /* private mode: the toggle still works for this page */
    }
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={dark}
      aria-label={compact ? (dark ? "Switch to Day register" : "Switch to Night shift") : undefined}
      className={cn(
        "inline-flex h-9 items-center gap-2 rounded-sm px-2.5 text-body text-ink-2 transition-colors duration-(--duration-fast) ease-(--ease-out) hover:bg-sunk hover:text-ink",
        className,
      )}
    >
      {dark ? <Sun size={16} aria-hidden /> : <Moon size={16} aria-hidden />}
      {!compact && (dark ? "Day register" : "Night shift")}
    </button>
  );
}
