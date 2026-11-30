import { getAmountOutV2, v2FeePaid } from "@/lib/venues/v2math";
import { simulateExactInput, simulateSwap, type V3PoolState } from "@/lib/venues/v3math";
import { priceWad, returnPpm, valueUsdWad, WAD } from "@/lib/math/units";
import { sessionAt } from "@/lib/stock/session";
import type { ExitPoint, FeedSeries, ReplayCapture, ReplayPoint, V3MintBurn, V3Swap } from "./types";

const key = (b: number, li: number) => b * 1_000_000 + li;

/** Tick map that can be moved to any (block, logIndex) position by applying/unapplying Mint/Burn deltas. */
export class TickMapCursor {
  net: Map<number, bigint>;
  gross: Map<number, bigint>;
  private events: V3MintBurn[];
  /** number of events (sorted ascending) currently applied */
  private applied: number;

  private range: [number, number];

  constructor(cap: ReplayCapture["v3"]) {
    this.range = cap.coveredRange;
    this.net = new Map(cap.headTicks.map(([t, n]) => [t, BigInt(n)]));
    this.gross = new Map(cap.headTicks.map(([t, , g]) => [t, BigInt(g)]));
    this.events = [...cap.mintsBurns].sort((a, b) => key(a.block, a.logIndex) - key(b.block, b.logIndex));
    this.applied = this.events.length; // head state includes every event
  }

  private delta(e: V3MintBurn, sign: 1n | -1n) {
    const amt = BigInt(e.amount) * (e.kind === "mint" ? 1n : -1n) * sign;
    this.net.set(e.tickLower, (this.net.get(e.tickLower) ?? 0n) + amt);
    this.net.set(e.tickUpper, (this.net.get(e.tickUpper) ?? 0n) - amt);
    this.gross.set(e.tickLower, (this.gross.get(e.tickLower) ?? 0n) + amt);
    this.gross.set(e.tickUpper, (this.gross.get(e.tickUpper) ?? 0n) + amt);
  }

  /** Move so that exactly the events with key <= k are applied. */
  moveTo(k: number) {
    while (this.applied > 0 && key(this.events[this.applied - 1].block, this.events[this.applied - 1].logIndex) > k) {
      this.applied--;
      this.delta(this.events[this.applied], -1n);
    }
    while (this.applied < this.events.length && key(this.events[this.applied].block, this.events[this.applied].logIndex) <= k) {
      this.delta(this.events[this.applied], 1n);
      this.applied++;
    }
  }

  initializedTicks(): Map<number, bigint> {
    const m = new Map<number, bigint>();
    for (const [t, g] of this.gross) {
      // only ticks inside the range read from TickLens at the pinned head are known exactly
      if (t < this.range[0] || t > this.range[1]) continue;
      if (g < 0n) throw new Error(`tick ${t} gross < 0 — window events inconsistent with head state`);
      if (g > 0n) m.set(t, this.net.get(t) ?? 0n);
    }
    return m;
  }

  eventsBetween(kExclusive: number, kInclusive: number): V3MintBurn[] {
    return this.events.filter((e) => {
      const ek = key(e.block, e.logIndex);
      return ek > kExclusive && ek <= kInclusive;
    });
  }
}

/** Active liquidity after `swap`, adjusted for in-range mints/burns up to key k. */
export function liquidityAt(cursor: TickMapCursor, swap: V3Swap, k: number): bigint {
  let L = BigInt(swap.liquidity);
  for (const e of cursor.eventsBetween(key(swap.block, swap.logIndex), k)) {
    if (e.tickLower <= swap.tick && swap.tick < e.tickUpper) L += BigInt(e.amount) * (e.kind === "mint" ? 1n : -1n);
  }
  return L;
}

function feedAt(series: FeedSeries | undefined, ts: number) {
  if (!series) return null;
  let r: FeedSeries["rounds"][number] | null = null;
  for (const x of series.rounds) {
    if (x.updatedAt <= ts) r = x;
    else break;
  }
  if (!r) return null;
  return { answer: BigInt(r.answer), updatedAt: r.updatedAt, decimals: series.decimals, ageSec: ts - r.updatedAt, stale: ts - r.updatedAt > series.heartbeatSec };
}

export interface DeriveOptions {
  /** position size in traded-token base units */
  size: bigint;
}

export interface DerivedReplay {
  points: ReplayPoint[];
  summary: {
    first: ReplayPoint;
    last: ReplayPoint;
    pairReturnPpm: string | null;
    usdReturnPpm: string | null;
    exitReturnPpm: string | null;
    exitCoverage: { reproduced: number; unavailable: number };
    /** last-point haircut: (usd mark − exit) / usd mark, ppm */
    exitHaircutPpm: string | null;
  };
}

/** Pure derivation of the replay timeline from a capture. Same input → same output. */
export function deriveReplay(cap: ReplayCapture, opts: DeriveOptions): DerivedReplay {
  const m = cap.market;
  const tradedDec = m.traded.decimals;
  const stockDec = m.stock.decimals;
  const syncs = [cap.v2.syncBeforeWindow, ...cap.v2.syncs].sort((a, b) => key(a.block, a.logIndex) - key(b.block, b.logIndex));
  const v3swaps = [...cap.v3.swaps].sort((a, b) => key(a.block, a.logIndex) - key(b.block, b.logIndex));
  const stockIsV3Token0 = cap.v3.token0.toLowerCase() === m.stock.address.toLowerCase();
  const cursor = new TickMapCursor(cap.v3);
  const pts = [...cap.points].sort((a, b) => a.block - b.block);

  // walk descending so the cursor only ever unapplies
  const derived: ReplayPoint[] = new Array(pts.length);
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    const k = key(p.block, 999_999);
    let sync = syncs[0];
    for (const s of syncs) if (key(s.block, s.logIndex) <= k) sync = s; else break;
    const r0 = BigInt(sync.reserve0), r1 = BigInt(sync.reserve1);
    const [rTraded, rStock] = m.tradedIsToken0 ? [r0, r1] : [r1, r0];
    const pairPrice = priceWad(rTraded, tradedDec, rStock, stockDec);

    const fm = feedAt(cap.feeds.market, p.ts);
    const fc = feedAt(cap.feeds.continuous, p.ts);
    const stockUsd = fm ? (fm.answer * WAD) / 10n ** BigInt(fm.decimals) : null;
    const stockUsdC = fc ? (fc.answer * WAD) / 10n ** BigInt(fc.decimals) : null;
    // USD mark = size × pairPrice × stockUsd   (all WAD)
    const stockValue = (opts.size * pairPrice) / 10n ** BigInt(tradedDec); // stock units in WAD
    const usdMark = fm ? valueUsdWad((stockValue * 10n ** BigInt(stockDec)) / WAD, stockDec, fm.answer, fm.decimals) : null;

    // exit: v2 leg exact from reserves, v3 leg from reconstructed state
    let exit: ExitPoint;
    try {
      const stockOut = getAmountOutV2(opts.size, rTraded, rStock);
      let last: V3Swap | undefined;
      for (const s of v3swaps) if (key(s.block, s.logIndex) <= k) last = s; else break;
      if (!last) {
        exit = { status: "unavailable", reason: "No V3 swap observation at or before this block in the capture" };
      } else {
        cursor.moveTo(k);
        const state: V3PoolState = {
          sqrtPriceX96: BigInt(last.sqrtPriceX96), tick: last.tick, liquidity: liquidityAt(cursor, last, k),
          fee: cap.v3.fee, tickSpacing: cap.v3.tickSpacing, ticks: cursor.initializedTicks(), coveredRange: cap.v3.coveredRange,
        };
        const sim = simulateExactInput(state, stockOut, stockIsV3Token0);
        if (sim.leftCoveredRange) exit = { status: "unavailable", reason: "Swap would cross beyond the reconstructed tick range" };
        else if (sim.exhausted) exit = { status: "unavailable", reason: "Pool liquidity exhausted for this size" };
        else exit = { status: "reproduced", stockOut: stockOut.toString(), usdgOut: sim.amountOut.toString(), v2FeeTraded: v2FeePaid(opts.size).toString(), v3FeeStock: sim.feePaid.toString(), ticksCrossed: sim.ticksCrossed };
      }
    } catch (e) {
      exit = { status: "unavailable", reason: (e as Error).message };
    }
    derived[i] = {
      block: p.block, ts: p.ts, session: sessionAt(p.ts),
      reserveTraded: rTraded.toString(), reserveStock: rStock.toString(), pairPriceWad: pairPrice.toString(), pairReturnPpm: null,
      stockUsdWad: stockUsd?.toString() ?? null, stockFeedAgeSec: fm?.ageSec ?? null, stockFeedStale: fm?.stale ?? true,
      stockUsdContinuousWad: stockUsdC?.toString() ?? null,
      usdMarkWad: usdMark?.toString() ?? null, usdReturnPpm: null, exit, exitReturnPpm: null, flowCount: 0,
    };
  }
  // returns relative to the first point, and flow counts
  const first = derived[0];
  const firstExit = first.exit.status === "reproduced" ? BigInt(first.exit.usdgOut!) : null;
  let prevBlock = -1;
  for (const d of derived) {
    d.pairReturnPpm = returnPpm(BigInt(first.pairPriceWad), BigInt(d.pairPriceWad))?.toString() ?? null;
    d.usdReturnPpm = first.usdMarkWad && d.usdMarkWad ? returnPpm(BigInt(first.usdMarkWad), BigInt(d.usdMarkWad))?.toString() ?? null : null;
    d.exitReturnPpm = firstExit !== null && d.exit.status === "reproduced" ? returnPpm(firstExit, BigInt(d.exit.usdgOut!))?.toString() ?? null : null;
    d.flowCount = cap.v2.swaps.filter((s) => s.block > prevBlock && s.block <= d.block).length;
    prevBlock = d.block;
  }
  const last = derived[derived.length - 1];
  const reproduced = derived.filter((d) => d.exit.status === "reproduced").length;
  let haircut: string | null = null;
  if (last.usdMarkWad && last.exit.status === "reproduced") {
    const exitWad = BigInt(last.exit.usdgOut!) * 10n ** BigInt(18 - cap.market.quote.decimals);
    haircut = returnPpm(BigInt(last.usdMarkWad), exitWad)?.toString() ?? null;
  }
  return {
    points: derived,
    summary: {
      first, last,
      pairReturnPpm: last.pairReturnPpm, usdReturnPpm: last.usdReturnPpm, exitReturnPpm: last.exitReturnPpm,
      exitCoverage: { reproduced, unavailable: derived.length - reproduced },
      exitHaircutPpm: haircut,
    },
  };
}

/**
 * Re-derive each recorded V3 swap from the previous swap's post-state plus the
 * reconstructed tick map, and compare with the logged sqrtPriceX96. This is the
 * Verifier's proof that the tick-map rollback is faithful.
 */
export function verifyV3Reconstruction(cap: ReplayCapture): { checked: number; exact: number; mismatches: { tx: string; block: number; detail: string }[] } {
  const cursor = new TickMapCursor(cap.v3);
  const swaps = [...cap.v3.swaps].sort((a, b) => key(a.block, a.logIndex) - key(b.block, b.logIndex));
  const adjacent = new Set(cap.v3.consecutive);
  let checked = 0, exact = 0;
  const mismatches: { tx: string; block: number; detail: string }[] = [];
  for (let i = swaps.length - 1; i >= 1; i--) {
    const s = swaps[i], prev = swaps[i - 1];
    // Only verify pairs the capture proved adjacent (prev directly precedes s in the pool)
    if (!adjacent.has(`${prev.tx}:${prev.logIndex}>${s.tx}:${s.logIndex}`)) continue;
    const kBefore = key(s.block, s.logIndex) - 1;
    cursor.moveTo(kBefore);
    const state: V3PoolState = {
      sqrtPriceX96: BigInt(prev.sqrtPriceX96), tick: prev.tick, liquidity: liquidityAt(cursor, prev, kBefore),
      fee: cap.v3.fee, tickSpacing: cap.v3.tickSpacing, ticks: cursor.initializedTicks(), coveredRange: cap.v3.coveredRange,
    };
    const a0 = BigInt(s.amount0), a1 = BigInt(s.amount1);
    const zeroForOne = a0 > 0n;
    const amountIn = zeroForOne ? a0 : a1;
    checked++;
    try {
      const out = zeroForOne ? -a1 : -a0;
      const loggedSqrt = BigInt(s.sqrtPriceX96);
      // The log doesn't say whether the swap was exact-in, exact-out, or price-limited; any exact match proves the state.
      const tries = [
        simulateSwap(state, amountIn, zeroForOne),
        simulateSwap(state, -out, zeroForOne),
        simulateSwap(state, amountIn, zeroForOne, loggedSqrt),
      ];
      const hit = tries.find((sim) => sim.sqrtPriceAfter === loggedSqrt && sim.amountOut === out && sim.amountIn === amountIn);
      if (hit) exact++;
      else {
        const sim = tries[0];
        mismatches.push({ tx: s.tx, block: s.block, detail: `sqrtP Δ ${(sim.sqrtPriceAfter - loggedSqrt).toString()}, out Δ ${(sim.amountOut - out).toString()}` });
      }
    } catch (e) {
      mismatches.push({ tx: s.tx, block: s.block, detail: (e as Error).message });
    }
  }
  return { checked, exact, mismatches };
}
