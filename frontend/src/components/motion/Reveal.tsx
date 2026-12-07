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
      initial={reduce ? false : { opacity: 0, y: 4 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-60px" }}
      transition={{ ...tBase, delay }}
    >
      {children}
    </motion.div>
  );
}
