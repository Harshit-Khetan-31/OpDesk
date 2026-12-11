import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Our type scale (tokens.css @theme: --text-caption … --text-display-l) are font sizes, not colours.
// Without this, twMerge reads `text-body` as a text colour and drops the real colour class next to it.
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [{ text: ["caption", "table", "body", "lead", "title", "display-s", "display-m", "display-l", "display-xl"] }],
    },
  },
});

/** Joins class names and lets later Tailwind classes win over earlier ones. */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
