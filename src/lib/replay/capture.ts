/**
 * Replay capture library (used by scripts/capture-replay.ts and the Replay specialist).
 */
import { decodeAbiParameters, getAddress, type Address, type Hex } from "viem";
import { blockTimestamp, blockTimestamps, getLogsChunked, latestBlockNumber } from "@/lib/chain/rpc";
import { readFeedRoundsSince, readTickMap, readToken, readV2Pair, readV3Pool, quoteV3Single, v3GetPool, RPC_LABEL } from "@/lib/chain/readers";
import { TOPICS } from "@/lib/chain/abis";
import { MAINNET, ANALYSIS_NETWORK } from "@/lib/config/networks";
import { feedsForSymbol, stockRegistry } from "@/lib/stock/registry";
import { simulateExactInput } from "@/lib/venues/v3math";
import { getAmountOutV2 } from "@/lib/venues/v2math";
import { parseUnitsStrict } from "@/lib/math/units";
import type { CaptureCheck, FeedSeries, ReplayCapture, V2Liq, V2Swap, V2Sync, V3MintBurn, V3Swap } from "@/lib/replay/types";

const word = (d: Hex, i: number) => BigInt("0x" + d.slice(2 + i * 64, 2 + (i + 1) * 64));
const int24 = (t: Hex) => Number(BigInt.asIntN(24, BigInt(t)));

async function blockAtOrBefore(ts: number, lo: number, hi: number): Promise<number> {
  // binary search over block timestamps
  while (lo < hi) {
    const mid = Math.floor((lo + hi + 1) / 2);
    if ((await blockTimestamp(mid)) <= ts) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export interface CaptureOptions {
  pair: Address;
  days: number;
  stepSec: number;
  /** traded-token amount (decimal string) used for the head-block self-check */
  checkSize: string;
  log?: (...a: unknown[]) => void;
}

export async function captureReplay(opts: CaptureOptions): Promise<ReplayCapture> {
  const { pair: PAIR, days: DAYS, stepSec: STEP_SEC, checkSize: SIZE } = opts;
  const log = opts.log ?? (() => {});
  const checks: CaptureCheck[] = [];
  const pinned = (await latestBlockNumber()) - 5;
  const P = BigInt(pinned);
  const pinnedTs = await blockTimestamp(pinned);
  log("pinned block", pinned, new Date(pinnedTs * 1000).toISOString());

  // ---- market identity
  const { state: pair } = await readV2Pair(PAIR, P);
  checks.push({ id: "pair-factory", label: "Official Uniswap V2 factory returns this pair", ok: pair.factoryConfirms, detail: `factory ${pair.factory}` });
  const reg = await stockRegistry();
  const s0 = reg.map.get(pair.token0.toLowerCase()), s1 = reg.map.get(pair.token1.toLowerCase());
  const stock = s0 ?? s1;
  if (!stock) throw new Error("Neither pair token is a registered Robinhood Stock Token on chain 4663");
  checks.push({ id: "stock-registry", label: "Paired asset matched to RHJ Stock Token registry by address + chainId", ok: true, detail: `${stock.symbol} ${stock.address} chain ${stock.chainId} (${reg.origin})` });
  const tradedAddr = s0 ? pair.token1 : pair.token0;
  const tradedIsToken0 = !s0;
  const [{ token: traded }, { token: stockTok }, { token: usdg }] = await Promise.all([readToken(tradedAddr, P), readToken(stock.address, P), readToken(MAINNET.USDG.address, P)]);
  checks.push({ id: "decimals", label: "Decimals read on-chain", ok: stockTok.decimals === stock.decimals && usdg.decimals === MAINNET.USDG.decimals, detail: `${traded.symbol}=${traded.decimals} ${stockTok.symbol}=${stockTok.decimals} USDG=${usdg.decimals}` });

  // ---- exit route stock -> USDG on V3: choose the fee tier with the best output for the stock leg at the pinned block
  const sizeBase = parseUnitsStrict(SIZE, traded.decimals);
  const [rT, rS] = tradedIsToken0 ? [pair.reserve0, pair.reserve1] : [pair.reserve1, pair.reserve0];
  const stockOutHead = getAmountOutV2(sizeBase, rT, rS);
  let best: { pool: Address; fee: number; out: bigint } | null = null;
  for (const fee of [100, 500, 3000, 10000]) {
    const pool = await v3GetPool(stock.address, MAINNET.USDG.address, fee, P);
    if (!pool) continue;
    try {
      const q = await quoteV3Single(stock.address, MAINNET.USDG.address, fee, stockOutHead, P);
      log("v3 fee", fee, pool, "out", q.amountOut);
      if (!best || q.amountOut > best.out) best = { pool, fee, out: q.amountOut };
    } catch (e) {
      log("quote failed fee", fee, (e as Error).message.slice(0, 80));
    }
  }
  if (!best) throw new Error("No V3 stock/USDG pool quotes");
  const { info: v3 } = await readV3Pool(best.pool, P);
  checks.push({ id: "v3-factory", label: "Official Uniswap V3 factory returns the exit pool", ok: v3.factoryConfirms, detail: `${v3.pool} fee ${v3.fee}` });
  const tm = await readTickMap(v3.pool, v3.tick, v3.tickSpacing, 12, P);
  log("tick map", tm.ticks.size, "ticks, range", tm.coveredRange);
  const stockIsV3Token0 = getAddress(v3.token0) === stock.address;
  const headSim = simulateExactInput(
    { sqrtPriceX96: v3.sqrtPriceX96, tick: v3.tick, liquidity: v3.liquidity, fee: v3.fee, tickSpacing: v3.tickSpacing, ticks: new Map([...tm.ticks].filter(([t]) => (tm.gross.get(t) ?? 0n) > 0n)), coveredRange: tm.coveredRange },
    stockOutHead, stockIsV3Token0,
  );
  checks.push({ id: "v3-math-vs-quoter", label: "AFTERBELL V3 math equals Uniswap QuoterV2 at the pinned block", ok: headSim.amountOut === best.out, detail: `sim ${headSim.amountOut} vs QuoterV2 ${best.out} for ${stockOutHead} ${stock.symbol}` });

  // ---- window
  const fromTs = pinnedTs - DAYS * 86400;
  const approxRate = 9.3;
  const guess = Math.max(1, pinned - Math.round((pinnedTs - fromTs) * approxRate * 1.1));
  const fromBlock = (await blockAtOrBefore(fromTs, guess, pinned)) + 1;
  log("window from block", fromBlock);

  // ---- V2 logs
  const [syncLogs, swapLogs, mintLogs, burnLogs] = await Promise.all([
    getLogsChunked({ address: PAIR, topics: [TOPICS.v2Sync] }, fromBlock, pinned),
    getLogsChunked({ address: PAIR, topics: [TOPICS.v2Swap] }, fromBlock, pinned),
    getLogsChunked({ address: PAIR, topics: [TOPICS.v2Mint] }, fromBlock, pinned),
    getLogsChunked({ address: PAIR, topics: [TOPICS.v2Burn] }, fromBlock, pinned),
  ]);
  let before: V2Sync | null = null;
  for (let hi = fromBlock - 1; hi > 0 && !before; hi -= 2_000_000) {
    const l = await getLogsChunked({ address: PAIR, topics: [TOPICS.v2Sync] }, Math.max(0, hi - 1_999_999), hi);
    const x = l.at(-1);
    if (x) before = { block: x.blockNumber, logIndex: x.logIndex, tx: x.transactionHash, reserve0: word(x.data, 0).toString(), reserve1: word(x.data, 1).toString() };
  }
  if (!before) throw new Error("no sync before window");
  const syncs: V2Sync[] = syncLogs.map((x) => ({ block: x.blockNumber, logIndex: x.logIndex, tx: x.transactionHash, reserve0: word(x.data, 0).toString(), reserve1: word(x.data, 1).toString() }));
  const swaps: V2Swap[] = swapLogs.map((x) => ({
    block: x.blockNumber, logIndex: x.logIndex, tx: x.transactionHash,
    sender: getAddress("0x" + x.topics[1].slice(26)), to: getAddress("0x" + x.topics[2].slice(26)),
    amount0In: word(x.data, 0).toString(), amount1In: word(x.data, 1).toString(), amount0Out: word(x.data, 2).toString(), amount1Out: word(x.data, 3).toString(),
  }));
  const mints: V2Liq[] = mintLogs.map((x) => ({ block: x.blockNumber, logIndex: x.logIndex, tx: x.transactionHash, sender: getAddress("0x" + x.topics[1].slice(26)), amount0: word(x.data, 0).toString(), amount1: word(x.data, 1).toString() }));
  const burns: V2Liq[] = burnLogs.map((x) => ({ block: x.blockNumber, logIndex: x.logIndex, tx: x.transactionHash, sender: getAddress("0x" + x.topics[1].slice(26)), amount0: word(x.data, 0).toString(), amount1: word(x.data, 1).toString() }));
  const lastSync = syncs.at(-1) ?? before;
  checks.push({ id: "v2-sync-head", label: "Last Sync log equals getReserves() at the pinned block", ok: BigInt(lastSync.reserve0) === pair.reserve0 && BigInt(lastSync.reserve1) === pair.reserve1, detail: `sync ${lastSync.tx} block ${lastSync.block}` });
  log("v2", syncs.length, "syncs", swaps.length, "swaps", mints.length, "mints", burns.length, "burns");

  // ---- sample points: hourly grid + every V2 swap block
  const grid: number[] = [];
  for (let t = fromTs + STEP_SEC; t < pinnedTs; t += STEP_SEC) grid.push(t);
  const rate = (pinned - fromBlock) / (pinnedTs - fromTs);
  const gridBlocks = grid.map((t) => Math.min(pinned, fromBlock + Math.round((t - fromTs) * rate)));
  const pointBlocks = [...new Set([fromBlock, ...gridBlocks, ...swaps.map((s) => s.block), pinned])].sort((a, b) => a - b);
  log("points", pointBlocks.length);
  const tsMap = await blockTimestamps([...pointBlocks, before.block, ...syncs.map((s) => s.block), ...mints.map((s) => s.block), ...burns.map((s) => s.block)]);

  // ---- V3: last two swaps at or before each point (adjacent pair) — enough to rebuild state and self-check
  const v3swaps = new Map<string, V3Swap>();
  const consecutive = new Set<string>();
  const decodeV3Swap = (x: { data: Hex; blockNumber: number; logIndex: number; transactionHash: Hex }): V3Swap => {
    const [a0, a1, sp, L, t] = decodeAbiParameters([{ type: "int256" }, { type: "int256" }, { type: "uint160" }, { type: "uint128" }, { type: "int24" }], x.data);
    return { block: x.blockNumber, logIndex: x.logIndex, tx: x.transactionHash, amount0: a0.toString(), amount1: a1.toString(), sqrtPriceX96: sp.toString(), liquidity: L.toString(), tick: Number(t) };
  };
  let earliestNeeded = fromBlock;
  for (const b of pointBlocks) {
    let span = 3000, got: V3Swap[] = [];
    while (got.length < 2 && span <= 3_000_000) {
      const l = await getLogsChunked({ address: v3.pool, topics: [TOPICS.v3Swap] }, Math.max(0, b - span), b);
      got = l.map(decodeV3Swap);
      span *= 10;
    }
    const lastTwo = got.slice(-2);
    for (const s of lastTwo) v3swaps.set(`${s.tx}:${s.logIndex}`, s);
    if (lastTwo.length === 2) consecutive.add(`${lastTwo[0].tx}:${lastTwo[0].logIndex}>${lastTwo[1].tx}:${lastTwo[1].logIndex}`);
    if (lastTwo[0]) earliestNeeded = Math.min(earliestNeeded, lastTwo[0].block);
  }
  log("v3 swaps kept", v3swaps.size, "earliest", earliestNeeded);

  // ---- V3 mint/burn from earliestNeeded to pinned (rollback deltas)
  const [v3m, v3b] = await Promise.all([
    getLogsChunked({ address: v3.pool, topics: [TOPICS.v3Mint] }, earliestNeeded, pinned),
    getLogsChunked({ address: v3.pool, topics: [TOPICS.v3Burn] }, earliestNeeded, pinned),
  ]);
  const mintsBurns: V3MintBurn[] = [
    ...v3m.map((x) => {
      const [, amount] = decodeAbiParameters([{ type: "address" }, { type: "uint128" }, { type: "uint256" }, { type: "uint256" }], x.data);
      return { block: x.blockNumber, logIndex: x.logIndex, tx: x.transactionHash, kind: "mint" as const, tickLower: int24(x.topics[2]), tickUpper: int24(x.topics[3]), amount: amount.toString() };
    }),
    ...v3b.map((x) => {
      const [amount] = decodeAbiParameters([{ type: "uint128" }, { type: "uint256" }, { type: "uint256" }], x.data);
      return { block: x.blockNumber, logIndex: x.logIndex, tx: x.transactionHash, kind: "burn" as const, tickLower: int24(x.topics[2]), tickUpper: int24(x.topics[3]), amount: amount.toString() };
    }),
  ].filter((e) => e.amount !== "0");
  log("v3 mint/burn deltas", mintsBurns.length);

  // ---- feeds
  const feeds = feedsForSymbol(stock.symbol);
  const mk = feeds.find((f) => f.kind === "market-hours");
  const ct = feeds.find((f) => f.kind === "continuous");
  if (!mk) throw new Error("no market-hours Chainlink feed for " + stock.symbol);
  const series = async (f: typeof mk): Promise<FeedSeries> => {
    const rounds = await readFeedRoundsSince(f.proxy, fromTs - 3 * 86400, P);
    return { name: f.name, proxy: f.proxy, decimals: f.decimals, heartbeatSec: f.heartbeatSec, kind: f.kind, rounds: rounds.map((r) => ({ roundId: r.roundId.toString(), answer: r.answer.toString(), updatedAt: r.updatedAt })) };
  };
  const usdgFeed = { name: "USDG / USD", proxy: MAINNET.chainlink.usdgUsd, aggregator: MAINNET.chainlink.usdgUsd, decimals: 8, heartbeatSec: 86400, kind: "continuous" as const };
  const [market, continuous, usdgSeries] = await Promise.all([series(mk), ct ? series(ct) : Promise.resolve(undefined), series(usdgFeed)]);
  checks.push({ id: "feed-coverage", label: "Market-hours feed has a round before the window start", ok: market.rounds[0].updatedAt <= fromTs, detail: `${market.rounds.length} rounds; first ${new Date(market.rounds[0].updatedAt * 1000).toISOString()}` });

  const blockTs: Record<string, number> = {};
  for (const [b, t] of tsMap) blockTs[b] = t;
  const v3swapList = [...v3swaps.values()].sort((a, b) => a.block - b.block || a.logIndex - b.logIndex);
  const capturedAt = new Date().toISOString();
  const id = `${traded.symbol.toLowerCase()}-${stock.symbol.toLowerCase()}-${capturedAt.slice(0, 10)}`;
  const cap: ReplayCapture = {
    schema: "afterbell.replay.v1", id, label: "Recorded mainnet replay", capturedAt, chainId: ANALYSIS_NETWORK.chainId, rpc: RPC_LABEL(),
    pinnedBlock: pinned, pinnedTimestamp: pinnedTs,
    window: { fromBlock, toBlock: pinned, fromTs: tsMap.get(fromBlock)!, toTs: pinnedTs },
    market: {
      venue: "uniswap-v2", pair: PAIR, factory: pair.factory, token0: pair.token0, token1: pair.token1, tradedIsToken0,
      traded: { address: traded.address, symbol: traded.symbol, name: traded.name, decimals: traded.decimals },
      stock: { address: stock.address, symbol: stock.symbol, name: stock.name, decimals: stockTok.decimals, registryId: stock.id, multiplier: stock.currentMultiplier, registrySource: "https://api.robinhood.com/rhj/assets" },
      quote: { address: usdg.address, symbol: usdg.symbol, name: usdg.name, decimals: usdg.decimals },
    },
    route: [
      { venue: "uniswap-v2", pool: PAIR, tokenIn: traded.address, tokenOut: stock.address, feePips: 3000 },
      { venue: "uniswap-v3", pool: v3.pool, tokenIn: stock.address, tokenOut: usdg.address, feePips: v3.fee },
    ],
    v2: { syncBeforeWindow: before, syncs, swaps, mints, burns },
    v3: {
      pool: v3.pool, token0: v3.token0, token1: v3.token1, fee: v3.fee, tickSpacing: v3.tickSpacing,
      head: { sqrtPriceX96: v3.sqrtPriceX96.toString(), tick: v3.tick, liquidity: v3.liquidity.toString() },
      headTicks: [...tm.ticks].map(([t, n]) => [t, n.toString(), (tm.gross.get(t) ?? 0n).toString()] as [number, string, string]),
      coveredRange: tm.coveredRange, mintsBurns, swaps: v3swapList, consecutive: [...consecutive],
    },
    feeds: { market, continuous, usdg: usdgSeries },
    points: pointBlocks.map((b) => ({ block: b, ts: tsMap.get(b)! })),
    blockTs,
    checks,
    sources: [
      { label: "Robinhood Chain RPC (public)", url: "https://docs.robinhood.com/chain/connecting/" },
      { label: "RHJ Stock Token registry", url: "https://api.robinhood.com/rhj/assets" },
      { label: "Robinhood token contracts (USDG, WETH)", url: "https://docs.robinhood.com/chain/contracts" },
      { label: "Uniswap deployments (Robinhood Chain)", url: "https://developers.uniswap.org/deployments.json" },
      { label: "Chainlink Robinhood feeds", url: "https://docs.chain.link/data-feeds/tokenized-equity-feeds/robinhood" },
      { label: "Stock Token oracle semantics", url: "https://docs.robinhood.com/chain/oracles-and-price-feeds" },
    ],
  };
  for (const c of checks) log(c.ok ? "PASS" : "FAIL", c.id, c.detail);
  return cap;
}
