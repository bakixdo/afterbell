/**
 * US-equity session classification for display. This is AFTERBELL's
 * interpretation of the calendar (America/New_York), NOT an on-chain fact:
 *   regular   09:30–16:00 ET Mon–Fri
 *   pre/post  04:00–09:30, 16:00–20:00 ET Mon–Fri  ("extended")
 *   overnight 20:00–04:00 ET Sun 20:00 → Fri 04:00 ("overnight")
 *   closed    Fri 20:00 → Sun 20:00 ET, and NYSE full-day holidays
 * Per-asset tradability comes from the RHJ /assets `tradingCapabilities` field.
 * The measured fact the app relies on is feed freshness (updatedAt), not this label.
 */
export type Session = "regular" | "extended" | "overnight" | "closed";

/** NYSE full-day holidays 2026 (https://www.nyse.com/markets/hours-calendars). */
const HOLIDAYS_2026 = new Set([
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19",
  "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
]);

function nyParts(tsSec: number) {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hour12: false,
  });
  const p = Object.fromEntries(f.formatToParts(new Date(tsSec * 1000)).map((x) => [x.type, x.value]));
  const hour = Number(p.hour) % 24;
  return { date: `${p.year}-${p.month}-${p.day}`, weekday: p.weekday as string, minutes: hour * 60 + Number(p.minute) };
}

export function sessionAt(tsSec: number): Session {
  const { date, weekday, minutes } = nyParts(tsSec);
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(weekday);
  if (day === 6) return "closed";
  if (day === 0) return minutes >= 20 * 60 ? "overnight" : "closed";
  if (HOLIDAYS_2026.has(date)) return "closed";
  if (minutes >= 9 * 60 + 30 && minutes < 16 * 60) return "regular";
  if ((minutes >= 4 * 60 && minutes < 9 * 60 + 30) || (minutes >= 16 * 60 && minutes < 20 * 60)) return "extended";
  if (day === 5 && minutes >= 20 * 60) return "closed";
  return "overnight";
}

export const SESSION_LABEL: Record<Session, string> = {
  regular: "Regular session",
  extended: "Extended hours",
  overnight: "Overnight session",
  closed: "Market closed",
};
