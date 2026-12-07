// Shared motion values (design skill §5). Import these; never write durations inline.
import type { Transition, Variants } from "motion/react";

export const EASE_OUT = [0.2, 0, 0, 1] as const;
export const DUR = { fast: 0.16, base: 0.24, slow: 0.4 } as const;

export const tFast: Transition = { duration: DUR.fast, ease: EASE_OUT };
export const tBase: Transition = { duration: DUR.base, ease: EASE_OUT };
export const tSlow: Transition = { duration: DUR.slow, ease: EASE_OUT };

/** Page enter: fade + 4px rise. */
export const pageEnter: Variants = {
  hidden: { opacity: 0, y: 4 },
  show: { opacity: 1, y: 0, transition: tBase },
};

/** A list row arriving (queue, timeline): from 8px above. */
export const rowEnter: Variants = {
  hidden: { opacity: 0, y: -8 },
  show: { opacity: 1, y: 0, transition: tBase },
};

/** Stagger for small groups (cards, steps); capped so the whole group finishes within 300ms. */
export const stagger = (count: number): Transition => ({ staggerChildren: Math.min(0.06, 0.3 / Math.max(count, 1)) });
