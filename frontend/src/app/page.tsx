import type { Metadata } from "next";
import { Check, Minus } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";
import { Wordmark } from "@/components/brand/Seal";
import { Reveal } from "@/components/motion/Reveal";
import { ButtonLink } from "@/components/ui/Button";
import { Eyebrow } from "@/components/ui/Card";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import { Specimen } from "@/features/landing/Specimen";

export const metadata: Metadata = { title: { absolute: "OPDesk · the OPD register, rebuilt" } };

const STEPS = [
  { n: 1, title: "Book", body: "Reception picks the patient, the doctor and a free time. The token number is issued when the booking is confirmed." },
  { n: 2, title: "Check in", body: "The patient arrives and joins the waiting list in token order. No-shows and cancellations free the slot at once." },
  { n: 3, title: "Call in", body: "The doctor's lane shows who is being seen and who is next. One click moves the visit along." },
  { n: 4, title: "Complete", body: "The visit closes with its check-in, call-in and completion times recorded on the register." },
];

const HOLDS = [
  "Two people cannot take the same slot. Twenty parallel bookings for one slot give one confirmation and nineteen refusals, and this is tested.",
  "Token numbers run 1, 2, 3 for each doctor and day, with no gaps and no repeats, even when bookings arrive together.",
  "Each clinic sees only its own patients. The database enforces this on every query; the application cannot forget to.",
  "Medical record numbers (OPD-000214) are issued by the database in order, per clinic. The app never writes them.",
];
const DOESNT = [
  "That a doctor's decision was right. OPDesk records the visit; it does not judge it.",
  "That the demo data is real. Every patient in the demo clinics is generated and fake.",
  "That a patient is who they say they are. Reception still checks, as in any clinic.",
  "That anything outside the register exists yet. Consultations, billing and analytics are still being built.",
];

export default function Landing() {
  return (
    <div className="paper-grain">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-5">
        <Link href="/"><Wordmark /></Link>
        <nav aria-label="Site" className="flex items-center gap-1 text-body">
          <a href="#how" className="hidden rounded-sm px-3 py-1.5 text-ink-2 hover:bg-sunk hover:text-ink sm:block">How a visit moves</a>
          <a href="#holds" className="hidden rounded-sm px-3 py-1.5 text-ink-2 hover:bg-sunk hover:text-ink sm:block">What it guarantees</a>
          <ThemeToggle compact />
          <Link href="/login" className="rounded-sm px-3 py-1.5 font-medium text-ink hover:bg-sunk">Sign in</Link>
        </nav>
      </header>

      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-sm focus:bg-raised focus:px-3 focus:py-2 focus:shadow-hair">Skip to content</a>
      <main id="main">
        <section className="mx-auto grid w-full max-w-6xl items-center gap-12 px-6 pt-10 pb-20 lg:grid-cols-[1.05fr_1fr] lg:pt-16">
          <div>
            <Eyebrow>For clinics and nursing homes</Eyebrow>
            <h1 className="mt-4 font-display text-[clamp(2.5rem,6vw,4.25rem)] leading-[1.04] font-medium tracking-tight text-ink">
              The OPD register, rebuilt for the clinic you run.
            </h1>
            <p className="mt-6 max-w-lg text-lead text-ink-2">
              Patients, appointments and a live token queue in one place. Reception books, the doctor&apos;s lane shows who is next,
              and every record stays inside your clinic.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <ButtonLink href="/signup" variant="primary" size="lg">Start your clinic</ButtonLink>
              <ButtonLink href="/login" size="lg">See the demo clinic</ButtonLink>
            </div>
            <p className="mt-4 text-caption text-ink-3">The demo clinic is filled with generated, fake patients. Pick a demo role on the sign-in page.</p>
          </div>
          <Reveal><Specimen /></Reveal>
        </section>

        <div className="mx-auto w-full max-w-6xl px-6"><div className="rule-double" /></div>

        <section className="mx-auto w-full max-w-6xl px-6 py-20">
          <Reveal>
            <div className="grid overflow-hidden rounded-lg border border-ink/80 bg-raised md:grid-cols-2">
              <div className="p-8">
                <h2 className="font-display text-display-s font-medium text-ink">At the front desk</h2>
                <p className="mt-3 max-w-sm text-body text-ink-2">
                  Type a name, a number or an MRN. A misspelled name such as &ldquo;ananya kulkrni&rdquo; still finds Ananya Kulkarni.
                  Pick a free time and confirm; the token is issued on the spot.
                </p>
                <p className="mt-4 border-l border-rule-strong pl-3 text-caption text-ink-3">Search checks MRN and mobile first, then names, then similar spellings.</p>
                <ButtonLink href="/login" variant="ink" className="mt-6">Open the register</ButtonLink>
              </div>
              <div className="border-t border-dashed border-ink/60 p-8 md:border-t-0 md:border-l">
                <h2 className="font-display text-display-s font-medium text-ink">In the doctor&apos;s lane</h2>
                <p className="mt-3 max-w-sm text-body text-ink-2">
                  Each doctor has a lane: who is being seen, who is waiting in token order, and who has not arrived yet.
                  The list refreshes by itself, so the desk and the room agree.
                </p>
                <p className="mt-4 border-l border-rule-strong pl-3 text-caption text-ink-3">Moving a visit forward is one click; illegal moves are refused.</p>
                <ButtonLink href="/login" className="mt-6">See the queue</ButtonLink>
              </div>
            </div>
          </Reveal>
        </section>

        <section id="how" className="mx-auto w-full max-w-6xl px-6 py-20">
          <Reveal><h2 className="font-display text-display-s font-medium tracking-tight text-ink">How a visit moves</h2></Reveal>
          <ol className="mt-10 grid gap-8 md:grid-cols-4">
            {STEPS.map((s, i) => (
              <Reveal key={s.n} delay={i * 0.06}>
                <li className="border-t border-ink pt-4">
                  <p className="font-mono text-caption text-ink-3">Step {s.n}</p>
                  <h3 className="mt-2 text-lead font-semibold text-ink">{s.title}</h3>
                  <p className="mt-1 text-body text-ink-2">{s.body}</p>
                </li>
              </Reveal>
            ))}
          </ol>
        </section>

        <section id="holds" className="mx-auto w-full max-w-6xl px-6 pb-24">
          <Reveal><h2 className="max-w-lg font-display text-display-s font-medium tracking-tight text-ink">What the database guarantees, and what it doesn&apos;t</h2></Reveal>
          <Reveal className="mt-8">
            <div className="grid border-t-2 border-ink md:grid-cols-2">
              <div className="md:pr-8">
                <Eyebrow className="py-3">What holds</Eyebrow>
                <ul>{HOLDS.map((t) => <li key={t} className="flex gap-3 border-t border-rule py-3 text-body text-ink-2"><Check size={16} aria-hidden className="mt-0.5 shrink-0 text-moss" />{t}</li>)}</ul>
              </div>
              <div className="border-t border-rule md:border-t-0 md:border-l md:pl-8">
                <Eyebrow className="py-3">What it does not prove</Eyebrow>
                <ul>{DOESNT.map((t) => <li key={t} className="flex gap-3 border-t border-rule py-3 text-body text-ink-2"><Minus size={16} aria-hidden className="mt-0.5 shrink-0 text-ink-3" />{t}</li>)}</ul>
              </div>
            </div>
            <div className="rule-double mt-0" />
          </Reveal>
          <div className="mt-14 flex flex-wrap items-center justify-between gap-4 border-b border-rule pb-8">
            <p className="font-display text-display-s font-medium text-ink">Open the register for your clinic.</p>
            <ButtonLink href="/signup" variant="primary" size="lg">Start your clinic</ButtonLink>
          </div>
        </section>
      </main>

      <footer className="border-t border-rule">
        <p className="overflow-hidden px-6 py-2 font-mono text-[11px] tracking-[0.2em] whitespace-nowrap text-ink-3" aria-hidden>
          OPD-000001 · TOKEN 1 · OPD-000002 · TOKEN 2 · OPD-000003 · TOKEN 3 · OPD-000004 · TOKEN 4 · OPD-000005 · TOKEN 5 · OPD-000006 · TOKEN 6 · OPD-000007 · TOKEN 7 · OPD-000008 · TOKEN 8
        </p>
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-6 py-6 text-caption text-ink-3">
          <p>OPDesk is a college DBMS project. All patients in the demo are generated and fake.</p>
          <p><Link href="/login" className="inline-block py-2 hover:text-ink">Sign in</Link> · <Link href="/signup" className="inline-block py-2 hover:text-ink">Open a register</Link></p>
        </div>
      </footer>
    </div>
  );
}
