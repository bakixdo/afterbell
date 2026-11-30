import { listReplays, loadReplay } from "@/lib/agents/specialists";
import { deriveReplay, verifyV3Reconstruction } from "@/lib/replay/engine";
import { parseUnitsStrict } from "@/lib/math/units";
import type { ReplayCapture } from "@/lib/replay/types";

const cache = new Map<string, unknown>();

export function replayIndex() {
  return listReplays()
    .sort((a, b) => b.pinnedBlock - a.pinnedBlock)
    .map((c) => ({ id: c.id, label: c.label, capturedAt: c.capturedAt, pinnedBlock: c.pinnedBlock, window: c.window, pair: c.market.pair, traded: c.market.traded.symbol, stock: c.market.stock.symbol }));
}

export const DEFAULT_REPLAY_SIZE = "10000";

export function isCached(id: string, sizeInput: string): boolean {
  try {
    const cap = loadReplay(id);
    if (!cap) return true; // 404 path is cheap
    return cache.has(`${id}:${parseUnitsStrict(sizeInput, cap.market.traded.decimals)}`);
  } catch {
    return true; // invalid input is rejected cheaply
  }
}

export function replayView(id: string, sizeInput: string) {
  const cap = loadReplay(id);
  if (!cap) return null;
  const size = parseUnitsStrict(sizeInput, cap.market.traded.decimals);
  if (size <= 0n) throw new Error("Size must be greater than zero");
  if (size > 10n ** 30n) throw new Error("Size too large");
  const key = `${id}:${size}`;
  if (cache.has(key)) return cache.get(key);
  const d = deriveReplay(cap, { size });
  const v = verifyV3Reconstruction(cap);
  const view = {
    meta: meta(cap),
    size: size.toString(),
    sizeInput,
    points: d.points,
    summary: { pairReturnPpm: d.summary.pairReturnPpm, usdReturnPpm: d.summary.usdReturnPpm, exitReturnPpm: d.summary.exitReturnPpm, exitCoverage: d.summary.exitCoverage, exitHaircutPpm: d.summary.exitHaircutPpm },
    v3Reconstruction: { checked: v.checked, exact: v.exact, mismatches: v.mismatches.slice(0, 5) },
    flow: [
      ...cap.v2.swaps.map((s) => {
        const ti = cap.market.tradedIsToken0;
        const tradedDelta = ti ? BigInt(s.amount0In) - BigInt(s.amount0Out) : BigInt(s.amount1In) - BigInt(s.amount1Out);
        const stockDelta = ti ? BigInt(s.amount1In) - BigInt(s.amount1Out) : BigInt(s.amount0In) - BigInt(s.amount0Out);
        return { kind: "swap" as const, block: s.block, ts: cap.blockTs[s.block], tx: s.tx, logIndex: s.logIndex, tradedDelta: tradedDelta.toString(), stockDelta: stockDelta.toString() };
      }),
      ...cap.v2.mints.map((m) => ({ kind: "mint" as const, block: m.block, ts: cap.blockTs[m.block], tx: m.tx, logIndex: m.logIndex, tradedDelta: (cap.market.tradedIsToken0 ? m.amount0 : m.amount1), stockDelta: (cap.market.tradedIsToken0 ? m.amount1 : m.amount0) })),
      ...cap.v2.burns.map((m) => ({ kind: "burn" as const, block: m.block, ts: cap.blockTs[m.block], tx: m.tx, logIndex: m.logIndex, tradedDelta: "-" + (cap.market.tradedIsToken0 ? m.amount0 : m.amount1), stockDelta: "-" + (cap.market.tradedIsToken0 ? m.amount1 : m.amount0) })),
    ].sort((a, b) => a.block - b.block || a.logIndex - b.logIndex),
  };
  if (cache.size > 50) cache.delete(cache.keys().next().value!);
  cache.set(key, view);
  return view;
}

function meta(cap: ReplayCapture) {
  return {
    id: cap.id, label: cap.label, capturedAt: cap.capturedAt, chainId: cap.chainId, rpc: cap.rpc,
    pinnedBlock: cap.pinnedBlock, pinnedTimestamp: cap.pinnedTimestamp, window: cap.window, market: cap.market, route: cap.route,
    checks: cap.checks, sources: cap.sources,
    feeds: { market: { name: cap.feeds.market.name, proxy: cap.feeds.market.proxy, heartbeatSec: cap.feeds.market.heartbeatSec, rounds: cap.feeds.market.rounds.length }, continuous: cap.feeds.continuous ? { name: cap.feeds.continuous.name, proxy: cap.feeds.continuous.proxy, rounds: cap.feeds.continuous.rounds.length } : null },
    v3: { pool: cap.v3.pool, fee: cap.v3.fee, ticks: cap.v3.headTicks.length, coveredRange: cap.v3.coveredRange, mintsBurns: cap.v3.mintsBurns.length, swaps: cap.v3.swaps.length },
    counts: { syncs: cap.v2.syncs.length, swaps: cap.v2.swaps.length, mints: cap.v2.mints.length, burns: cap.v2.burns.length },
  };
}

export type ReplayView = NonNullable<ReturnType<typeof replayView>> & { meta: ReturnType<typeof meta> };
