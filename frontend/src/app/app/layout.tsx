import type { ReactNode } from "react";
import { StaffGuard } from "@/features/auth/StaffGuard";

// The staff area renders after the browser confirms the session with GET /auth/me (the cookie belongs to the
// API's origin), so there is no static shell to validate. Opt the segment out of instant-navigation checks.
export const instant = false;

export default function StaffLayout({ children }: { children: ReactNode }) {
  return <StaffGuard>{children}</StaffGuard>;
}
