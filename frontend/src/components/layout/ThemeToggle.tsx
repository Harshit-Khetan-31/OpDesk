"use client";

import { Moon, Sun } from "@phosphor-icons/react";
import { useState } from "react";

/**
 * Toggles the `dark` class on <html> ("Night shift" palette in tokens.css).
 * Temporary version for the T0.4 swatch page: no persistence yet (the app shell adds that in T3.3).
 */
export function ThemeToggle() {
  const [dark, setDark] = useState(false);

  function toggle() {
    const next = !document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", next);
    setDark(next);
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={dark}
      className="inline-flex h-8 items-center gap-2 rounded-sm border border-rule bg-raised px-3 text-body text-ink-2 transition-colors duration-(--duration-fast) ease-(--ease-out) hover:border-rule-strong hover:text-ink"
    >
      {dark ? <Sun size={16} aria-hidden /> : <Moon size={16} aria-hidden />}
      {dark ? "Day register" : "Night shift"}
    </button>
  );
}
