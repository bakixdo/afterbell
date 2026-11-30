/**
 * Re-derive a recorded replay deterministically and prove the V3 tick-map
 * reconstruction reproduces logged on-chain swaps.
 *   npm run replay:verify -- data/replays/ripe-nvda-2026-11-15.json --size 10000
 */
import "./load-env";
import { readFileSync } from "node:fs";
import { deriveReplay, verifyV3Reconstruction } from "@/lib/replay/engine";
import { formatPpmAsPercent, formatUnitsFixed, parseUnitsStrict } from "@/lib/math/units";
import type { ReplayCapture } from "@/lib/replay/types";

const file = process.argv[2] || "data/replays/ripe-nvda-2026-11-15.json";
const sizeArg = process.argv.includes("--size") ? process.argv[process.argv.indexOf("--size") + 1] : "10000";
const cap = JSON.parse(readFileSync(file, "utf8")) as ReplayCapture;
const size = parseUnitsStrict(sizeArg, cap.market.traded.decimals);

const t0 = Date.now();
const d = deriveReplay(cap, { size });
const v = verifyV3Reconstruction(cap);
const ms = Date.now() - t0;

const fmtUsd = (w: string | null) => (w ? "$" + formatUnitsFixed(BigInt(w), 18, 2) : "—");
const fmtUsdg = (x?: string) => (x ? formatUnitsFixed(BigInt(x), cap.market.quote.decimals, 2) + " USDG" : "unavailable");
console.log(`replay ${cap.id}  pinned block ${cap.pinnedBlock}  points ${d.points.length}  derive+verify ${ms}ms`);
console.log(`V3 reconstruction: ${v.exact}/${v.checked} logged swaps reproduced exactly`);
for (const mm of v.mismatches.slice(0, 5)) console.log("  mismatch", mm);
const s = d.summary;
console.log(`first ${new Date(s.first.ts * 1000).toISOString()}  pair ${formatUnitsFixed(BigInt(s.first.pairPriceWad), 18, 8)}  usd ${fmtUsd(s.first.usdMarkWad)}  exit ${fmtUsdg(s.first.exit.usdgOut)}`);
console.log(`last  ${new Date(s.last.ts * 1000).toISOString()}  pair ${formatUnitsFixed(BigInt(s.last.pairPriceWad), 18, 8)}  usd ${fmtUsd(s.last.usdMarkWad)}  exit ${fmtUsdg(s.last.exit.usdgOut)}`);
console.log(`returns: pair ${formatPpmAsPercent(s.pairReturnPpm ? BigInt(s.pairReturnPpm) : null)}  usd ${formatPpmAsPercent(s.usdReturnPpm ? BigInt(s.usdReturnPpm) : null)}  exit ${formatPpmAsPercent(s.exitReturnPpm ? BigInt(s.exitReturnPpm) : null)}  haircut(last) ${formatPpmAsPercent(s.exitHaircutPpm ? BigInt(s.exitHaircutPpm) : null)}`);
console.log(`exit coverage: ${s.exitCoverage.reproduced} reproduced, ${s.exitCoverage.unavailable} unavailable`);
if (process.argv.includes("--table")) {
  for (const p of d.points.filter((_, i) => i % 6 === 0 || i === d.points.length - 1))
    console.log(new Date(p.ts * 1000).toISOString().slice(0, 16), p.session.padEnd(9), "pair", formatPpmAsPercent(p.pairReturnPpm ? BigInt(p.pairReturnPpm) : null).padStart(8), "usd", formatPpmAsPercent(p.usdReturnPpm ? BigInt(p.usdReturnPpm) : null).padStart(8), "exit", fmtUsdg(p.exit.usdgOut).padStart(14), "feedAge", String(p.stockFeedAgeSec), p.stockFeedStale ? "STALE" : "");
}
if (v.mismatches.length > 0 || cap.checks.some((c) => !c.ok)) process.exitCode = 2;
