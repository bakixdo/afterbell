import { formatPpmAsPercent, formatUnitsFixed } from "@/lib/math/units";

export const EXPLORER = "https://robinhoodchain.blockscout.com";
export const TESTNET_EXPLORER = "https://explorer.testnet.chain.robinhood.com";
export const txUrl = (h: string, explorer = EXPLORER) => `${explorer}/tx/${h}`;
export const addrUrl = (a: string, explorer = EXPLORER) => `${explorer}/address/${a}`;
export const blockUrl = (b: number, explorer = EXPLORER) => `${explorer}/block/${b}`;

export const usdg = (base: string | null | undefined, places = 2) => (base ? formatUnitsFixed(BigInt(base), 6, places) : "—");
export const usdWad = (w: string | null | undefined, places = 2) => (w ? "$" + formatUnitsFixed(BigInt(w), 18, places) : "—");
export const wad = (w: string | null | undefined, places = 6) => (w ? formatUnitsFixed(BigInt(w), 18, places) : "—");
export const tok = (base: string | null | undefined, decimals: number, places = 2) => (base ? formatUnitsFixed(BigInt(base), decimals, places) : "—");
export const pct = (ppm: string | null | undefined, places = 2) => formatPpmAsPercent(ppm === null || ppm === undefined ? null : BigInt(ppm), places);
export const toNum = (base: string | null | undefined, decimals: number) => (base ? Number(base) / 10 ** decimals : null);
export const short = (a: string, n = 6) => (a.length > 2 * n + 2 ? `${a.slice(0, n + 2)}…${a.slice(-n)}` : a);
export const signClass = (ppm: string | null | undefined) => (!ppm ? "" : BigInt(ppm) > 0n ? "gain" : BigInt(ppm) < 0n ? "loss" : "");

const dtf = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" });
export const utc = (ts: number) => dtf.format(new Date(ts * 1000)) + " UTC";
export const isoShort = (ts: number) => new Date(ts * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
export function ago(sec: number): string {
  if (sec < 90) return `${Math.round(sec)}s`;
  if (sec < 5400) return `${Math.round(sec / 60)} min`;
  if (sec < 172800) return `${Math.round(sec / 3600)} h`;
  return `${Math.round(sec / 86400)} d`;
}
