// The OPDesk register seal: a guilloche rosette (spirograph curves) inside a ring of microtext.
// Drawn from math so it is our own artwork; strokes use currentColor / tokens, never raw colours.
import { cn } from "@/lib/cn";

/** Hypotrochoid-style rosette path, closed, centred at (0,0). */
function rosette(R: number, r: number, d: number, steps = 720): string {
  const k = (R - r) / r;
  let p = "";
  const turns = r / gcd(Math.round(R), Math.round(r));
  const total = Math.PI * 2 * turns;
  for (let i = 0; i <= steps * turns; i++) {
    const t = (i / (steps * turns)) * total;
    const x = (R - r) * Math.cos(t) + d * Math.cos(k * t);
    const y = (R - r) * Math.sin(t) - d * Math.sin(k * t);
    p += `${i === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)}`;
  }
  return p + "Z";
}
function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

const RING_TEXT = "OPDESK · OUTPATIENT REGISTER · TOKEN · CONSULT · BILL · ";

export function Seal({ className, label = "Seal of the OPDesk register" }: { className?: string; label?: string }) {
  const outer = rosette(96, 8, 22, 160);
  const inner = rosette(60, 5, 14, 160);
  return (
    <svg viewBox="-130 -130 260 260" className={cn("text-tide", className)} role="img" aria-label={label}>
      <defs>
        <path id="seal-ring" d="M0,-112 a112,112 0 1,1 -0.01,0" />
      </defs>
      <circle r="124" fill="none" stroke="currentColor" strokeWidth="1" />
      <circle r="100" fill="none" stroke="currentColor" strokeWidth="1.25" />
      {/* tick marks like a dial */}
      {Array.from({ length: 72 }, (_, i) => {
        const a = (i / 72) * Math.PI * 2;
        const r1 = 101;
        const r2 = i % 6 === 0 ? 106 : 103.5;
        return (
          <line
            key={i}
            x1={(Math.cos(a) * r1).toFixed(2)}
            y1={(Math.sin(a) * r1).toFixed(2)}
            x2={(Math.cos(a) * r2).toFixed(2)}
            y2={(Math.sin(a) * r2).toFixed(2)}
            stroke="var(--rule-strong)"
            strokeWidth="1"
          />
        );
      })}
      <text className="font-mono" fontSize="11" fill="currentColor">
        <textPath href="#seal-ring" startOffset="0" textLength="696" lengthAdjust="spacing">
          {RING_TEXT}
        </textPath>
      </text>
      <path d={outer} fill="none" stroke="currentColor" strokeWidth="0.45" opacity="0.85" />
      <path d={inner} fill="none" stroke="var(--clay)" strokeWidth="0.45" opacity="0.75" />
      <circle r="34" fill="var(--paper)" stroke="currentColor" strokeWidth="1.25" />
      <text
        className="font-display"
        fontSize="30"
        fontWeight="600"
        textAnchor="middle"
        dominantBaseline="central"
        fill="currentColor"
      >
        Rx
      </text>
    </svg>
  );
}

/** Small mark for the header: a ruled register page with a clay margin line. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn("size-6", className)} aria-hidden fill="none">
      <circle cx="12" cy="12" r="11" stroke="currentColor" strokeWidth="1.25" />
      <circle cx="12" cy="12" r="7.5" stroke="currentColor" strokeWidth="0.75" strokeDasharray="1.5 1.5" />
      <path d="M9 7.5v9" stroke="var(--clay)" strokeWidth="1.25" strokeLinecap="round" />
      <path d="M11.5 9.5h4M11.5 12h4M11.5 14.5h2.5" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 text-ink", className)}>
      <LogoMark />
      <span className="font-display text-title font-semibold tracking-tight">OPDesk</span>
    </span>
  );
}
