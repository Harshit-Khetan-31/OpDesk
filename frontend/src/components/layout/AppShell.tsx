"use client";
import {
  CalendarCheck,
  CalendarPlus,
  ChartLineUp,
  ChatTeardropText,
  House,
  List,
  Receipt,
  SignOut,
  Stethoscope,
  UsersThree,
  IdentificationCard,
  X,
} from "@phosphor-icons/react";
import * as D from "@radix-ui/react-dialog";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Wordmark } from "@/components/brand/Seal";
import { cn } from "@/lib/cn";
import type { Role, Session } from "@/lib/api/types";
import { ROLE_LABEL, useLogout } from "@/features/auth/useSession";
import { ThemeToggle } from "./ThemeToggle";

interface NavItem {
  href: string;
  label: string;
  icon: ReactNode;
  roles: Role[];
  exact?: boolean;
}
const NAV: NavItem[] = [
  { href: "/app", label: "Today", icon: <House size={18} aria-hidden />, roles: ["owner", "admin", "receptionist", "doctor"], exact: true },
  { href: "/app/dashboard", label: "Dashboard", icon: <ChartLineUp size={18} aria-hidden />, roles: ["owner", "admin"] },
  { href: "/app/ask", label: "Ask OPDesk", icon: <ChatTeardropText size={18} aria-hidden />, roles: ["owner", "admin"] },
  { href: "/app/appointments", label: "Appointments", icon: <CalendarCheck size={18} aria-hidden />, roles: ["owner", "admin", "receptionist", "doctor"] },
  { href: "/app/book", label: "Book a visit", icon: <CalendarPlus size={18} aria-hidden />, roles: ["owner", "admin", "receptionist"] },
  { href: "/app/billing", label: "Billing", icon: <Receipt size={18} aria-hidden />, roles: ["owner", "admin", "receptionist"] },
  { href: "/app/patients", label: "Patients", icon: <IdentificationCard size={18} aria-hidden />, roles: ["owner", "admin", "receptionist", "doctor"] },
  { href: "/app/doctors", label: "Doctors", icon: <Stethoscope size={18} aria-hidden />, roles: ["owner", "admin", "receptionist", "doctor"] },
  { href: "/app/staff", label: "Staff", icon: <UsersThree size={18} aria-hidden />, roles: ["owner", "admin"] },
];

function isActive(path: string, item: NavItem) {
  return item.exact ? path === item.href : path === item.href || path.startsWith(`${item.href}/`);
}

function Nav({ session, onNavigate }: { session: Session; onNavigate?: () => void }) {
  const path = usePathname();
  const items = NAV.filter((n) => n.roles.includes(session.user.role));
  return (
    <nav aria-label="Main" className="flex flex-col gap-0.5">
      {items.map((item) => {
        const active = isActive(path, item);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative flex h-9 items-center gap-3 rounded-sm px-3 text-body transition-colors duration-(--duration-fast) ease-(--ease-out)",
              active ? "bg-raised font-medium text-ink shadow-hair" : "text-ink-2 hover:bg-paper hover:text-ink",
            )}
          >
            {active && <span aria-hidden className="absolute top-2 bottom-2 left-0 w-0.5 rounded-full bg-clay" />}
            {item.icon}
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

function Sidebar({ session, onNavigate }: { session: Session; onNavigate?: () => void }) {
  const logout = useLogout();
  return (
    <div className="flex h-full flex-col gap-6 bg-sunk px-3 py-4">
      <Link href="/app" onClick={onNavigate} className="px-2">
        <Wordmark />
      </Link>
      <div className="px-2">
        <p className="truncate text-body font-medium text-ink">{session.clinic.name}</p>
        <p className="font-mono text-caption text-ink-2">{session.clinic.slug}</p>
      </div>
      <Nav session={session} onNavigate={onNavigate} />
      <div className="mt-auto flex flex-col gap-3 border-t border-rule pt-4">
        <div className="px-2">
          <p className="truncate text-body text-ink">{session.user.fullName}</p>
          <p className="text-caption text-ink-2">{ROLE_LABEL[session.user.role]}</p>
        </div>
        <div className="flex items-center justify-between">
          <ThemeToggle />
          <button
            type="button"
            onClick={logout}
            className="inline-flex h-9 items-center gap-2 rounded-sm px-2.5 text-body text-ink-2 hover:bg-paper hover:text-ink"
          >
            <SignOut size={16} aria-hidden /> Sign out
          </button>
        </div>
      </div>
    </div>
  );
}

export function AppShell({ session, children }: { session: Session; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-sm focus:bg-raised focus:px-3 focus:py-2 focus:shadow-hair">Skip to content</a>
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 border-r border-rule lg:block">
        <Sidebar session={session} />
      </aside>

      <D.Root open={open} onOpenChange={setOpen}>
        <D.Portal>
          <D.Overlay className="fixed inset-0 z-40 bg-scrim/45 lg:hidden" />
          <D.Content
            aria-describedby={undefined}
            className="fixed inset-y-0 left-0 z-50 w-72 shadow-lift focus:outline-none data-[state=open]:animate-[opdesk-fade_160ms_var(--ease-out)] lg:hidden"
          >
            <D.Title className="sr-only">Menu</D.Title>
            <D.Close aria-label="Close menu" className="absolute top-3 right-3 z-10 flex size-9 items-center justify-center rounded-sm text-ink-2 hover:bg-paper">
              <X size={18} />
            </D.Close>
            <Sidebar session={session} onNavigate={() => setOpen(false)} />
          </D.Content>
        </D.Portal>
      </D.Root>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-rule bg-paper px-4 lg:hidden">
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="Open menu"
            className="flex size-9 items-center justify-center rounded-sm text-ink-2 hover:bg-sunk"
          >
            <List size={20} />
          </button>
          <Wordmark />
          <ThemeToggle compact />
        </header>
        <main id="main" className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 md:px-6 md:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}
