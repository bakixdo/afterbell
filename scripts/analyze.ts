/** CLI: run a full analysis and print the report headline.  npm run analyze -- <address> <size> [--public] */
import "./load-env";
import { createRun, getRun, getTasks } from "@/server/runs";
import { executeRun, sixHermesExecutions } from "@/server/orchestrator";
import { hermesStatus } from "@/server/hermes";
import { formatUnitsFixed } from "@/lib/math/units";

const [address = "0x9b8537be0fd5cf9b2ad495c5a85130d5bae4769d", size = "10000"] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const hs = hermesStatus(true);
const mode = process.argv.includes("--deterministic") || !hs.available ? "deterministic" : "hermes";
if (mode === "deterministic" && !process.argv.includes("--deterministic")) console.error("[analyze] Hermes unavailable:", hs.reasons.join(" "));
const id = createRun({ address, size }, { mode, isPublic: process.argv.includes("--public"), owner: null });
const t0 = Date.now();
await executeRun(id);
const run = getRun(id)!;
console.log(`run ${id} mode=${run.mode} status=${run.status} block=${run.pinned_block} ${(Date.now() - t0) / 1000}s ${run.error ?? ""}`);
for (const t of getTasks(id)) console.log(`  ${t.specialist.padEnd(9)} ${t.status.padEnd(10)} ${t.started_at?.slice(11, 23)} → ${t.finished_at?.slice(11, 23)} ${t.error ?? ""}`);
if (run.report_json) {
  const r = JSON.parse(run.report_json);
  const h = r.headline;
  console.log("exit", h.netExitUsdg && formatUnitsFixed(BigInt(h.netExitUsdg), 6, 2), "USDG", h.exitStatus, "| usd mark", h.usdMarkWad && formatUnitsFixed(BigInt(h.usdMarkWad), 18, 2), h.usdMarkStale ? "(stale)" : "", "| verifier", r.verification?.checks.filter((c: { ok: boolean }) => c.ok).length + "/" + r.verification?.checks.length);
  for (const g of r.verification?.inconsistencies ?? []) console.log("  INCONSISTENCY", g.check, g.detail);
  for (const g of r.verification?.gaps ?? []) console.log("  gap", g.check, "-", g.detail.slice(0, 120));
}
console.log(sixHermesExecutions(id).detail);
