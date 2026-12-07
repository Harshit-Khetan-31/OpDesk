"use client";
// Weekday × hour no-show heatmap, drawn by hand in SVG. The five sequential colours are --seq-1 … --seq-5.
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export interface HeatCell { weekday: number; hour: number; rate: number; total: number; noShows: number }

export function Heatmap({ cells, hours = [8, 21], label }: { cells: HeatCell[]; hours?: [number, number]; label: string }) {
  const [h0, h1] = hours;
  const cols = h1 - h0;
  const by = new Map(cells.map((c) => [`${c.weekday}-${c.hour}`, c]));
  const max = Math.max(1, ...cells.map((c) => c.rate));
  const bucket = (rate: number) => Math.min(5, Math.max(1, Math.ceil((rate / max) * 5)));
  const cw = 34, ch = 28, left = 36, top = 22;
  const w = left + cols * cw, h = top + 7 * ch;
  return (
    <figure>
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label} className="w-full min-w-[520px]">
        {Array.from({ length: cols }, (_, i) => (
          <text key={i} x={left + i * cw + cw / 2} y={14} textAnchor="middle" fontSize="11" fill="var(--ink-3)">
            {((h0 + i) % 12) || 12}{h0 + i >= 12 ? "p" : "a"}
          </text>
        ))}
        {DAYS.map((d, r) => (
          <g key={d}>
            <text x={0} y={top + r * ch + ch / 2 + 4} fontSize="11" fill="var(--ink-3)">{d}</text>
            {Array.from({ length: cols }, (_, i) => {
              const c = by.get(`${r + 1}-${h0 + i}`);
              return (
                <rect key={i} x={left + i * cw + 1} y={top + r * ch + 1} width={cw - 2} height={ch - 2} rx={2}
                  fill={c ? `var(--seq-${bucket(c.rate)})` : "var(--sunk)"}>
                  <title>{c ? `${d} ${h0 + i}:00 · ${c.rate.toFixed(1)}% no-show · ${c.noShows} of ${c.total} visits` : `${d} ${h0 + i}:00 · no visits`}</title>
                </rect>
              );
            })}
          </g>
        ))}
      </svg>
      <figcaption className="mt-2 flex items-center gap-2 text-caption text-ink-3">
        Lower
        {[1, 2, 3, 4, 5].map((n) => <span key={n} aria-hidden className="size-3 rounded-sm" style={{ background: `var(--seq-${n})` }} />)}
        Higher no-show rate (darkest = {max.toFixed(1)}%)
      </figcaption>
    </figure>
  );
}
