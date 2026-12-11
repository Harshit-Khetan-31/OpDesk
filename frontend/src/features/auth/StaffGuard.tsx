"use client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { Wordmark } from "@/components/brand/Seal";
import { AppShell } from "@/components/layout/AppShell";
import { ButtonLink } from "@/components/ui/Button";
import { ErrorState, Skeleton } from "@/components/ui/States";
import { useLogout, useSession } from "@/features/auth/useSession";

const BARE_ROUTES = new Set(["/app/queue/board"]);

// Staff area. The session cookie lives on the API's origin, so the guard runs in the browser via /auth/me;
// the API enforces every rule again on each request (this only decides what to show).
export function StaffGuard({ children }: { children: ReactNode }) {
  const { data: session, isPending, error, refetch } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const logout = useLogout();

  useEffect(() => {
    if (session === null) {
      const next = encodeURIComponent(window.location.pathname + window.location.search);
      router.replace(`/login?next=${next}`);
    }
  }, [session, router]);

  // The TV board stays dark from the first frame (no light app-shell skeleton flashing on the waiting-room screen).
  if (BARE_ROUTES.has(pathname) && (error || isPending || !session)) {
    return (
      <div className="dark flex min-h-dvh flex-col justify-center bg-paper text-ink" aria-busy={!error || undefined}>
        {error && <ErrorState error={error} onRetry={() => refetch()} />}
      </div>
    );
  }
  if (error) return <ErrorState error={error} onRetry={() => refetch()} className="min-h-dvh justify-center" />;
  if (isPending || session === null || session === undefined) {
    return (
      <div className="flex min-h-dvh" aria-busy="true">
        <div className="hidden w-60 shrink-0 flex-col gap-4 border-r border-rule bg-sunk p-5 lg:flex">
          <Skeleton className="h-6 w-28" />
          <Skeleton className="w-36" />
          {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-8" />)}
        </div>
        <div className="flex-1 p-8">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="mt-6 h-48" />
        </div>
      </div>
    );
  }
  if (session.user.role === "patient") {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
        <Wordmark />
        <p className="font-display text-display-s text-ink">This area is for clinic staff.</p>
        <p className="max-w-md text-body text-ink-2">
          You are signed in as a patient of {session.clinic.name}. The patient portal opens in a later release; for now,
          ask the front desk to book or change a visit.
        </p>
        <div className="flex gap-2">
          <ButtonLink href="/">Back to the home page</ButtonLink>
          <button type="button" onClick={logout} className="h-9 rounded-sm px-4 text-body text-ink-2 hover:bg-sunk">
            Sign out
          </button>
        </div>
      </div>
    );
  }
  // The TV queue board fills the screen with no sidebar or top bar (design skill §9).
  if (BARE_ROUTES.has(pathname)) return <>{children}</>;
  return <AppShell session={session}>{children}</AppShell>;
}
