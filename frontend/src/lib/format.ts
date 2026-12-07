// Every money, date and phone shown in the UI goes through here (design skill §2, frontend conventions §10).
const TZ = "Asia/Kolkata"; // clinics.timezone default; the session's clinic timezone overrides where known

const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2 });

/** "1250.00" (API money string) → "₹1,250.00". Never parses into arithmetic. */
export function formatMoney(value: string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  return Number.isFinite(n) ? money.format(n) : value;
}

/** "2026-11-27" or an ISO timestamp → "27 Nov 2026". */
export function formatDate(value: string | Date | null | undefined, tz = TZ): string {
  if (!value) return "—";
  const d = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : new Date(value);
  const opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" };
  if (!(typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value))) opts.timeZone = tz;
  else opts.timeZone = "UTC";
  return new Intl.DateTimeFormat("en-GB", opts).format(d);
}

/** ISO timestamp → "10:30 am" in the clinic's timezone. */
export function formatTime(value: string | Date | null | undefined, tz = TZ): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: tz })
    .format(new Date(value))
    .replace("AM", "am")
    .replace("PM", "pm");
}

/** ISO timestamp → "27 Nov 2026, 10:30 am". */
export function formatDateTime(value: string | Date | null | undefined, tz = TZ): string {
  if (!value) return "—";
  return `${formatDate(value, tz)}, ${formatTime(value, tz)}`;
}

/** Today's date (YYYY-MM-DD) on the clinic's wall clock. */
export function todayIn(tz = TZ): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/** Adds days to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** "2026-12-10" → "Wed 10 Dec". */
export function formatDayShort(date: string): string {
  return new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${date}T00:00:00Z`),
  );
}

/** Lists show 98•••••210 (frontend conventions §10). */
export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return "—";
  return phone.length === 10 ? `${phone.slice(0, 2)}•••••${phone.slice(7)}` : phone;
}

/** Whole years from a YYYY-MM-DD birth date. */
export function ageFrom(dob: string): number {
  const b = new Date(`${dob}T00:00:00Z`);
  const now = new Date();
  let age = now.getUTCFullYear() - b.getUTCFullYear();
  const m = now.getUTCMonth() - b.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < b.getUTCDate())) age -= 1;
  return Math.max(age, 0);
}

export const GENDER_LABEL: Record<string, string> = { female: "F", male: "M", other: "O", undisclosed: "–" };

/** "booked" → "Booked", "in_consultation" → "In consultation". */
export function humanize(s: string): string {
  const t = s.replace(/_/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Chart axes and tiles: 1250000 → "₹12.5L", 34000000 → "₹3.4Cr", 4200 → "₹4.2K". Display only, never arithmetic. */
export function formatMoneyCompact(n: number): string {
  const abs = Math.abs(n);
  const trim = (x: number) => String(Math.round(x * 10) / 10);
  if (abs >= 1e7) return `₹${trim(n / 1e7)}Cr`;
  if (abs >= 1e5) return `₹${trim(n / 1e5)}L`;
  if (abs >= 1e3) return `₹${trim(n / 1e3)}K`;
  return `₹${Math.round(n)}`;
}

/** 12.345 → "12.3%"; null → "—". */
export const formatPercent = (n: number | null | undefined): string => (n == null ? "—" : `${n.toFixed(1)}%`);
