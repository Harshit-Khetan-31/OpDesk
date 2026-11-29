// Temporary home page (T0.4): proves the design tokens, both themes and the three fonts work.
// The landing page replaces it in T8.1.
import { ThemeToggle } from "@/components/layout/ThemeToggle";

type Swatch = { name: string; className: string; use: string };

const surfaces: Swatch[] = [
  { name: "paper", className: "bg-paper", use: "Page background" },
  { name: "raised", className: "bg-raised", use: "Cards, inputs" },
  { name: "sunk", className: "bg-sunk", use: "Sidebar, table header" },
  { name: "rule", className: "bg-rule", use: "1px borders" },
  { name: "rule-strong", className: "bg-rule-strong", use: "Strong dividers" },
];

const inks: Swatch[] = [
  { name: "ink", className: "bg-ink", use: "Primary text" },
  { name: "ink-2", className: "bg-ink-2", use: "Secondary text" },
  { name: "ink-3", className: "bg-ink-3", use: "Hints" },
];

const accents: Swatch[] = [
  { name: "clay", className: "bg-clay", use: "The one accent" },
  { name: "clay-deep", className: "bg-clay-deep", use: "Hover, pressed" },
  { name: "clay-wash", className: "bg-clay-wash", use: "Accent wash" },
  { name: "tide", className: "bg-tide", use: "Data, links" },
  { name: "tide-deep", className: "bg-tide-deep", use: "Link hover" },
  { name: "tide-wash", className: "bg-tide-wash", use: "Info wash" },
];

const statuses = [
  { word: "Paid", className: "bg-moss-wash text-moss" },
  { word: "Waiting 40 min", className: "bg-saffron-wash text-saffron-text" },
  { word: "No-show", className: "bg-oxblood-wash text-oxblood" },
  { word: "Booked", className: "bg-tide-wash text-tide" },
];

const charts = ["--chart-1", "--chart-2", "--chart-3", "--chart-4", "--chart-5", "--chart-6"];
const sequence = ["--seq-1", "--seq-2", "--seq-3", "--seq-4", "--seq-5"];

function SwatchRow({ title, swatches }: { title: string; swatches: Swatch[] }) {
  return (
    <div>
      <h3 className="mb-2 text-caption tracking-wide text-ink-2">{title}</h3>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {swatches.map((s) => (
          <li key={s.name} className="overflow-hidden rounded-sm border border-rule bg-raised">
            <div className={`h-10 ${s.className}`} />
            <div className="px-2 py-1.5">
              <p className="font-mono text-caption text-ink">{s.className}</p>
              <p className="text-caption text-ink-3">{s.use}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Palette({ label }: { label: string }) {
  return (
    <section className="flex flex-col gap-6 rounded-lg border border-rule bg-paper p-6 text-ink">
      <h2 className="font-display text-display-s font-semibold">{label}</h2>

      <SwatchRow title="Surfaces" swatches={surfaces} />
      <SwatchRow title="Ink" swatches={inks} />
      <SwatchRow title="Accent and data" swatches={accents} />

      <div>
        <h3 className="mb-2 text-caption tracking-wide text-ink-2">Status (wash + text + word)</h3>
        <div className="flex flex-wrap gap-2">
          {statuses.map((s) => (
            <span key={s.word} className={`rounded-full px-2.5 py-0.5 text-caption font-medium ${s.className}`}>
              {s.word}
            </span>
          ))}
        </div>
      </div>

      <div>
        <h3 className="mb-2 text-caption tracking-wide text-ink-2">Chart series and heatmap scale</h3>
        <div className="flex gap-1">
          {charts.map((v) => (
            <span key={v} title={v} className="h-6 flex-1 rounded-xs" style={{ background: `var(${v})` }} />
          ))}
        </div>
        <div className="mt-1 flex gap-1">
          {sequence.map((v) => (
            <span key={v} title={v} className="h-6 flex-1 rounded-xs" style={{ background: `var(${v})` }} />
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="h-9 rounded-sm bg-clay px-4 font-medium text-on-clay hover:bg-clay-deep">
          Book appointment
        </button>
        <button type="button" className="h-9 rounded-sm border border-rule bg-raised px-4 text-ink hover:bg-sunk">
          Cancel
        </button>
        <a href="#fonts" className="text-tide underline underline-offset-2 hover:text-tide-deep">
          View patient
        </a>
      </div>

      <div className="ticket-perforated flex w-48 flex-col items-center rounded-sm py-4 shadow-hair">
        <span className="text-caption tracking-wide text-ink-2">Token</span>
        <span className="font-display text-display-l font-semibold tabular-nums">14</span>
        <span className="text-caption text-ink-3">Dr. Mehta · Room 2</span>
      </div>
    </section>
  );
}

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-8 px-4 py-8 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-4">
        <div>
          <p className="text-caption tracking-wide text-ink-3">OPDesk · T0.4 token check</p>
          <h1 className="font-display text-display-m font-semibold">Bone and Ink</h1>
          <p className="max-w-prose text-ink-2">
            Temporary page. The left panel follows the page theme; the right panel is always Night shift.
          </p>
        </div>
        <ThemeToggle />
      </header>

      <div className="grid gap-6 lg:grid-cols-2">
        <Palette label="Page theme" />
        <div className="dark">
          <Palette label="Night shift" />
        </div>
      </div>

      <section id="fonts" className="grid gap-4 rounded-lg border border-rule bg-raised p-6 shadow-hair md:grid-cols-3">
        <div>
          <p className="text-caption tracking-wide text-ink-3">font-display · Source Serif 4</p>
          <p className="font-display text-display-m font-semibold tabular-nums">₹1,25,000</p>
          <p className="font-display text-title">Today at Sharma Clinic</p>
        </div>
        <div>
          <p className="text-caption tracking-wide text-ink-3">font-sans · IBM Plex Sans 400 / 500 / 600</p>
          <p className="text-lead">Token 14 · Dr. Mehta · Room 2</p>
          <p className="font-medium">Ananya Kulkarni checked in at 10:30 am</p>
          <p className="font-semibold">3 patients waiting</p>
        </div>
        <div>
          <p className="text-caption tracking-wide text-ink-3">font-mono · IBM Plex Mono 400 / 500</p>
          <p className="font-mono text-table">OPD-000214 · INV-2026-0042</p>
          <p className="font-mono text-table font-medium tabular-nums">₹ 450.00 · 27 Nov 2026</p>
          <p className="font-mono text-table text-ink-2">select count(*) from appointments;</p>
        </div>
      </section>
    </main>
  );
}
