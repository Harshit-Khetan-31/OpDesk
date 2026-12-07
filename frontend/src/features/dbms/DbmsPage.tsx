"use client";
import Link from "next/link";
import { Wordmark } from "@/components/brand/Seal";
import { Eyebrow } from "@/components/ui/Card";
import { Table, Td, Th, Tr } from "@/components/ui/Table";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import { ANOMALIES, CONCEPTS, FDS, LOSSLESS, REGISTER_COLS, REGISTER_ROWS, STEPS } from "./content";
import { LiveSection } from "./LiveSection";
import { ZoomableDiagram } from "./ZoomableDiagram";

const TOC = [
  ["er", "The data model"], ["register", "The paper register"], ["fds", "What depends on what"], ["steps", "Normalizing it"],
  ["lossless", "Nothing is lost"], ["concepts", "Concept map"], ["live", "Live from the database"],
] as const;

function Section({ id, n, title, children }: { id: string; n: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 border-t border-rule py-12">
      <p className="font-mono text-caption text-ink-3">{n}</p>
      <h2 className="mt-1 font-display text-display-s font-medium tracking-tight text-ink">{title}</h2>
      <div className="mt-5 max-w-3xl space-y-4 text-body text-ink-2">{children}</div>
    </section>
  );
}

export function DbmsPage() {
  return (
    <div className="mx-auto w-full max-w-6xl px-6">
      <header className="flex items-center justify-between py-5">
        <Link href="/"><Wordmark /></Link>
        <nav className="flex items-center gap-1 text-body" aria-label="Site">
          <ThemeToggle compact />
          <Link href="/login" className="inline-flex h-9 items-center rounded-sm px-3 font-medium text-ink hover:bg-sunk">Sign in</Link>
        </nav>
      </header>

      <div className="grid gap-10 lg:grid-cols-[200px_minmax(0,1fr)]">
        <aside className="hidden lg:block">
          <nav aria-label="On this page" className="sticky top-6 flex flex-col gap-1 border-l border-rule pl-4">
            <Eyebrow className="mb-2">On this page</Eyebrow>
            {TOC.map(([id, label]) => <a key={id} href={`#${id}`} className="py-1 text-body text-ink-2 hover:text-ink">{label}</a>)}
          </nav>
        </aside>

        <main id="main" className="min-w-0">
          <div className="pb-10 pt-6">
            <Eyebrow>Under the hood</Eyebrow>
            <h1 className="mt-3 max-w-2xl font-display text-[clamp(2rem,4.5vw,3rem)] leading-[1.08] font-medium tracking-tight text-ink">How the OPD register became a database.</h1>
            <p className="mt-5 max-w-2xl text-lead text-ink-2">
              This page follows one paper register through the design: the data model, the dependencies hiding in it, the normal forms, and where each database
              concept is used in the running product. Every table and number here comes from the project&apos;s own scripts and migrations.
            </p>
          </div>

          <Section id="er" n="01" title="The data model">
            <p>28 tables: tenant-owned clinical and billing tables (each with a <span className="font-mono">clinic_id</span> and a Row-Level Security policy) and two shared catalogs (ICD-10 diagnoses and medicines). Zoom and scroll to read the keys and relationships.</p>
            <ZoomableDiagram src="/dbms/er-diagram.svg" alt="Entity-relationship diagram of the 28 OPDesk tables" />
          </Section>

          <Section id="register" n="02" title="The paper register">
            <p>Every clinic keeps a line per visit. Typed into one table it looks like this (6 of the 10 demo rows):</p>
            <div className="-mx-1 overflow-x-auto">
              <Table aria-label="The register as one table">
                <thead><tr>{REGISTER_COLS.map((c) => <Th key={c} className="whitespace-nowrap">{c}</Th>)}</tr></thead>
                <tbody>{REGISTER_ROWS.map((r) => <Tr key={r[0]}>{r.map((c, i) => <Td key={i} className={i === 0 || i === 2 || i === 8 || i === 12 ? "font-mono tabular-nums" : "whitespace-nowrap"}>{c}</Td>)}</Tr>)}</tbody>
              </Table>
            </div>
            <p>It works on paper. In a database it breaks three ways:</p>
            <dl className="grid gap-4 sm:grid-cols-3">
              {ANOMALIES.map((a) => (
                <div key={a.name} className="rounded-lg bg-raised p-4 shadow-hair"><dt className="text-body font-medium text-ink">{a.name}</dt><dd className="mt-1 text-body text-ink-2">{a.text}</dd></div>
              ))}
            </dl>
          </Section>

          <Section id="fds" n="03" title="What depends on what">
            <p>A functional dependency <span className="font-mono">X → Y</span> says two rows with the same X always have the same Y. A script tests each one against the data by grouping on X and counting groups where Y has more than one value.</p>
            <Table aria-label="Functional dependencies">
              <thead><tr><Th>Dependency</Th><Th>Meaning</Th><Th className="text-right">Violations</Th></tr></thead>
              <tbody>{FDS.map((f) => (
                <Tr key={f.fd}><Td className="font-mono whitespace-nowrap">{f.fd}</Td><Td>{f.meaning}</Td><Td className={`text-right font-mono tabular-nums ${f.violations === "0" ? "text-ink-3" : "text-oxblood"}`}>{f.violations}</Td></Tr>
              ))}</tbody>
            </Table>
            <p>A data check can show that a dependency is <em>broken</em>; it cannot prove one holds. Those are statements about the real world, such as &ldquo;a department has one floor&rdquo;.</p>
          </Section>

          <Section id="steps" n="04" title="Normalizing it">
            <ol className="space-y-6">
              {STEPS.map((s, i) => (
                <li key={s.id} id={s.id} className="rounded-lg bg-raised p-5 shadow-hair">
                  <p className="font-mono text-caption text-ink-3">Step {i + 1}</p>
                  <h3 className="mt-1 text-title font-medium text-ink">{s.title}</h3>
                  <p className="mt-2 text-body text-ink"><span className="font-medium">Rule.</span> {s.rule}</p>
                  <p className="mt-2 text-body text-ink-2">{s.did}</p>
                  <ul className="mt-3 space-y-1 border-t border-rule pt-3 font-mono text-caption text-ink-2">{s.result.map((r) => <li key={r}>{r}</li>)}</ul>
                </li>
              ))}
            </ol>
            <p>Some copies stay on purpose. <span className="font-mono">invoice_items.unit_price</span> and <span className="font-mono">lab_order_items.price_at_order</span> repeat a catalog price because the price <em>on the day</em> is a historical fact: raising a price later must not change an old bill.</p>
          </Section>

          <Section id="lossless" n="05" title="Nothing is lost">
            <p>Splitting a table is only safe if joining the pieces gives the original back. The demo script checks it both ways:</p>
            <Table aria-label="Lossless join check">
              <tbody>{LOSSLESS.map((l) => <Tr key={l.label}><Td className="font-medium text-ink">{l.label}</Td><Td className="font-mono">{l.value}</Td></Tr>)}</tbody>
            </Table>
          </Section>

          <Section id="concepts" n="06" title="Concept map">
            <p>Where each concept from the syllabus lives in the running product. The full map, with file names, is in <span className="font-mono">docs/DBMS-COVERAGE.md</span>.</p>
            <Table aria-label="Where each DBMS concept is used">
              <thead><tr><Th className="w-28">Area</Th><Th>Concept</Th><Th>Where</Th></tr></thead>
              <tbody>{CONCEPTS.map((c) => <Tr key={c.concept}><Td className="align-top text-ink-3">{c.area}</Td><Td className="align-top font-medium text-ink">{c.concept}</Td><Td className="align-top font-mono text-caption leading-5 whitespace-normal">{c.where}</Td></Tr>)}</tbody>
            </Table>
          </Section>

          <Section id="live" n="07" title="Live from the database">
            <LiveSection />
          </Section>
        </main>
      </div>
    </div>
  );
}
