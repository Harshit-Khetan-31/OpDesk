"use client";
import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { tBase } from "./presets";

/** Fades a block in with a 4px rise the first time it scrolls into view. */
export function Reveal({ children, delay = 0, className }: { children: ReactNode; delay?: number; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={className}
      // Same initial state on server and client (reduced motion is only known in the browser, so branching on
      // it here caused a hydration mismatch); reduced motion makes the reveal instant instead.
      initial={{ opacity: 0, y: 4 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-60px" }}
      transition={reduce ? { duration: 0 } : { ...tBase, delay }}
    >
      {children}
    </motion.div>
  );
}
