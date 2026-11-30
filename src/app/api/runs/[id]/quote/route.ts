import { getRun, upstreamOutputs } from "@/server/runs";
import { bad, canView, handle, json } from "@/server/http";
import { runExit } from "@/lib/agents/specialists";
import { latestBlockNumber } from "@/lib/chain/rpc";
import { jsonSafe } from "@/lib/math/units";
import type { ExitData, PairData, SpecialistResult } from "@/lib/agents/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Live exit quote for a finished report: the same deterministic route search and fixed-block simulation
 * the Exit specialist runs, at the latest block. The report itself is never changed; the page shows this
 * as the current, actionable number next to the agents' verified figure.
 * One computation per run is shared for 20s; at most 4 run at once across runs.
 */
const FRESH_MS = 20_000, MAX_INFLIGHT = 4;
const cache = new Map<string, { at: number; v: unknown }>();
const inflight = new Map<string, Promise<unknown>>();

async function liveQuote(runId: string) {
  const pair = (upstreamOutputs(runId).pair as SpecialistResult<PairData | null> | undefined)?.data;
  if (!pair) throw new Error("This report has no supported market to re-quote.");
  const r: SpecialistResult<ExitData> = await runExit(pair, BigInt((await latestBlockNumber()) - 2));
  const d = r.data;
  return {
    status: r.status, reason: r.reason ?? null,
    block: d?.block ?? null, quotedAt: d?.quotedAt ?? null, expiresAt: d?.expiresAt ?? null, ttlSec: d?.ttlSec ?? null,
    netUsdg: d?.netUsdg ?? null, netAfterGasUsdg: d?.netAfterGasUsdg ?? null, exitStatus: d?.status ?? "unavailable",
    route: d?.best?.label ?? null, gasUsdWad: d?.gas?.costUsdWad ?? null, checkedAt: new Date().toISOString(),
  };
}

export const GET = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  const run = getRun(id);
  if (!run || !(await canView(run))) return bad("Run not found", 404);
  if (run.status !== "succeeded") return bad("The analysis has not finished yet.", 409);
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < FRESH_MS) return json(hit.v);
  let p = inflight.get(id);
  if (!p) {
    if (inflight.size >= MAX_INFLIGHT) return bad("Busy re-quoting other reports; try again in a few seconds.", 429);
    p = liveQuote(id)
      .then((v) => {
        const safe = jsonSafe(v);
        cache.set(id, { at: Date.now(), v: safe });
        if (cache.size > 500) cache.delete(cache.keys().next().value as string);
        return safe;
      })
      .finally(() => inflight.delete(id));
    inflight.set(id, p);
  }
  return json(await p);
});
