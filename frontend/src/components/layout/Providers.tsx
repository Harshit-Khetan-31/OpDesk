"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "motion/react";
import type { ReactNode } from "react";
import { Toaster } from "sonner";
import { ApiError } from "@/lib/api/client";

let browserClient: QueryClient | undefined;
function getClient() {
  const make = () =>
    new QueryClient({
      defaultOptions: {
        queries: {
          staleTime: 15_000,
          refetchOnWindowFocus: true,
          // Don't retry what will fail the same way again (401/403/404/400).
          retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
        },
      },
    });
  if (typeof window === "undefined") return make();
  browserClient ??= make();
  return browserClient;
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={getClient()}>
      {/* reducedMotion="user": every motion component honours the OS setting (design skill §5). */}
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
      <Toaster
        position="bottom-right"
        duration={4000}
        toastOptions={{
          className: "!bg-ink !text-paper !border-0 !rounded-sm !font-sans !text-body !shadow-lift",
        }}
      />
    </QueryClientProvider>
  );
}
