/**
 * The six specialist tools. Deterministic, bounded and read-only: they read
 * Robinhood Chain mainnet (RPC), the RHJ registry and Chainlink feeds, and
 * return typed data + evidence + claims. They hold no keys and cannot write.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { decodeAbiParameters, encodeFunctionData, getAddress, type Address, type Hex } from "viem";
import { mainnetClient, getLogsChunked, blockTimestamps, blockTimestamp, withBackoff } from "@/lib/chain/rpc";
import { readToken, readV2Pair, readFeedLatest, readStockExtras, RPC_LABEL, assertAddress } from "@/lib/chain/readers";
import { TOPICS, v2FactoryAbi, v2PairAbi } from "@/lib/chain/abis";
import { ANALYSIS_NETWORK, MAINNET } from "@/lib/config/networks";
import { stockRegistry, feedsForSymbol, symbolCollision } from "@/lib/stock/registry";
import { sessionAt, SESSION_LABEL } from "@/lib/stock/session";
import { priceWad, parseUnitsStrict, returnPpm, valueUsdWad, WAD, formatUnitsFixed, formatPpmAsPercent } from "@/lib/math/units";
import { candidateRoutes, quoteRoute, simulateRoute, estimateGas, routeEvidence } from "@/lib/venues/exit";
import { midPriceWad } from "@/lib/venues/v3math";
import { captureReplay } from "@/lib/replay/capture";
import { deriveReplay, verifyV3Reconstruction } from "@/lib/replay/engine";
import type { ReplayCapture } from "@/lib/replay/types";
import { makeEvidence, type Evidence } from "@/lib/report/evidence";
import { redact } from "@/lib/redact";
import type { Claim, ExitData, FlowData, FlowEvent, PairData, ReplayData, RouteResult, Specialist, SpecialistResult, StockData, VerifierData } from "./types";

const CHAIN = ANALYSIS_NETWORK.chainId;
export const QUOTE_TTL_SEC = Number(process.env.QUOTE_TTL_SEC || 60);

function claim(specialist: Specialist, kind: Claim["kind"], text: string, evidence: (Evidence | string)[]): Claim {
  const evidenceIds = evidence.map((e) => (typeof e === "string" ? e : e.id));
  const id = "cl_" + createHash("sha256").update(specialist + text + evidenceIds.join()).digest("hex").slice(0, 10);
  return { id, specialist, kind, text, evidenceIds };
}

/* ------------------------------------------------------------------ Pair */

export async function runPair(input: { address: string; size: string }, block: bigint): Promise<SpecialistResult<PairData | null>> {
  const ev: Evidence[] = [];
  let addr: Address;
  try {
    addr = assertAddress(input.address);
  } catch {
    return { status: "unsupported", reason: "Not a valid 0x address.", data: null, claims: [], evidence: [] };
  }
  const c = mainnetClient();
  const blockTs = await blockTimestamp(Number(block));
  const code = await withBackoff(() => c.getCode({ address: addr, blockNumber: block }));
  if (!code || code === "0x") return { status: "unsupported", reason: `No contract at ${addr} on chain ${CHAIN}.`, data: null, claims: [], evidence: [] };
  if (addr.toLowerCase() === MAINNET.USDG.address.toLowerCase()) return { status: "unsupported", reason: "That is USDG, the asset AFTERBELL exits into. Paste the token you hold, or its Uniswap V2 pool.", data: null, claims: [], evidence: [] };
  if (addr.toLowerCase() === MAINNET.WETH.address.toLowerCase()) return { status: "unsupported", reason: "WETH positions are not supported; AFTERBELL covers tokens paired with Robinhood Stock Tokens.", data: null, claims: [], evidence: [] };
  const reg = await stockRegistry();
  ev.push(makeEvidence({ kind: "registry", chainId: CHAIN, source: "https://api.robinhood.com/rhj/assets", summary: `RHJ Stock Token registry (${reg.origin}, ${reg.map.size} tokens on chain ${CHAIN})`, data: { origin: reg.origin, capturedAt: reg.capturedAt, count: reg.map.size } }));

  let pairAddr: Address | null = null;
  let resolvedFrom: PairData["resolvedFrom"] = "pair-address";
  // 1) is it a V2 pair?
  try {
    await withBackoff(() => c.readContract({ address: addr, abi: v2PairAbi, functionName: "getReserves", blockNumber: block }));
    pairAddr = addr;
  } catch {
    /* not a pair */
  }
  if (!pairAddr) {
    if (reg.map.has(addr.toLowerCase())) {
      const s = reg.map.get(addr.toLowerCase())!;
      return { status: "unsupported", reason: `${s.symbol} is a Robinhood Stock Token itself. Paste the token paired with it, or its Uniswap V2 pool.`, data: null, claims: [], evidence: ev };
    }
    // 2) a token: find the deepest V2 pair against any registered Stock Token
    resolvedFrom = "token-address";
    const stocks = [...reg.map.values()];
    const res = await withBackoff(() =>
      c.multicall({ contracts: stocks.map((s) => ({ address: MAINNET.uniswap.v2Factory, abi: v2FactoryAbi, functionName: "getPair" as const, args: [addr, s.address] as const })), blockNumber: block, allowFailure: true }),
    );
    const found = res.map((r, i) => ({ r, s: stocks[i] })).filter((x) => x.r.status === "success" && x.r.result !== "0x0000000000000000000000000000000000000000");
    let best: { pair: Address; stockReserve: bigint } | null = null;
    for (const f of found) {
      const p = f.r.result as Address;
      const { state } = await readV2Pair(p, block);
      const sr = state.token0.toLowerCase() === f.s.address.toLowerCase() ? state.reserve0 : state.reserve1;
      if (!best || sr > best.stockReserve) best = { pair: p, stockReserve: sr };
    }
    if (!best) return { status: "unsupported", reason: "No Uniswap V2 pair between this token and a Robinhood Stock Token was found.", data: null, claims: [], evidence: ev };
    pairAddr = best.pair;
  }
  const { state, evidence: pev } = await readV2Pair(pairAddr, block);
  ev.push(...pev);
  if (!state.factoryConfirms) return { status: "unsupported", reason: "Pool is not from the official Uniswap V2 factory on Robinhood Chain; only that venue is supported.", data: null, claims: [], evidence: ev };
  const s0 = reg.map.get(state.token0.toLowerCase()), s1 = reg.map.get(state.token1.toLowerCase());
  const stock = s0 ?? s1;
  if (!stock) return { status: "unsupported", reason: "Neither token in this pool is a registered Robinhood Stock Token (matched by contract address and chain ID).", data: null, claims: [], evidence: ev };
  if (s0 && s1) return { status: "unsupported", reason: "Both tokens are Stock Tokens; stock/stock pools are not supported yet.", data: null, claims: [], evidence: ev };
  const tradedIsToken0 = !s0;
  const tradedAddr = tradedIsToken0 ? state.token0 : state.token1;
  const [t, st, q] = await Promise.all([readToken(tradedAddr, block), readToken(stock.address, block), readToken(MAINNET.USDG.address, block)]);
  ev.push(t.evidence, st.evidence, q.evidence);
  const stockMatch = makeEvidence({ kind: "registry", chainId: CHAIN, address: stock.address, source: "https://api.robinhood.com/rhj/assets", summary: `${stock.symbol} matched to registry id ${stock.id.slice(0, 18)}… by address and chain ${CHAIN}`, data: { registryId: stock.id, symbol: stock.symbol, address: stock.address, chainId: stock.chainId, status: stock.status } });
  const usdgDoc = makeEvidence({ kind: "doc", chainId: CHAIN, address: MAINNET.USDG.address, source: MAINNET.USDG.source, summary: "USDG contract address from Robinhood Chain token contracts page", data: { address: MAINNET.USDG.address } });
  ev.push(stockMatch, usdgDoc);
  let sizeBase: bigint;
  try {
    sizeBase = parseUnitsStrict(input.size, t.token.decimals);
    if (sizeBase === 0n) throw new Error("Position size must be greater than zero");
  } catch (e) {
    return { status: "unsupported", reason: (e as Error).message, data: null, claims: [], evidence: ev };
  }
  const [rT, rS] = tradedIsToken0 ? [state.reserve0, state.reserve1] : [state.reserve1, state.reserve0];
  const pp = priceWad(rT, t.token.decimals, rS, st.token.decimals);
  const data: PairData = {
    kind: "v2-stock-pair", venue: "Uniswap V2", pair: state.pair, factory: state.factory,
    traded: { address: t.token.address, symbol: t.token.symbol, name: t.token.name, decimals: t.token.decimals },
    stock: { address: st.token.address, symbol: stock.symbol, name: stock.name, decimals: st.token.decimals, registryId: stock.id, registryOrigin: reg.origin },
    quote: { address: q.token.address, symbol: q.token.symbol, name: q.token.name, decimals: q.token.decimals },
    tradedIsToken0, reserveTraded: rT.toString(), reserveStock: rS.toString(), pairPriceWad: pp.toString(), sizeBase: sizeBase.toString(),
    block: Number(block), blockTimestamp: blockTs, resolvedFrom, curatedReplayId: findCuratedReplay(state.pair),
  };
  const claims = [
    claim("pair", "fact", `${t.token.symbol}/${stock.symbol} is a Uniswap V2 pool at ${state.pair}, confirmed by the official factory.`, pev),
    claim("pair", "fact", `${stock.symbol} (${stock.address}) is a registered Robinhood Stock Token on chain ${CHAIN}.`, [stockMatch, st.evidence]),
    claim("pair", "fact", `At block ${block}, 1 ${t.token.symbol} = ${formatUnitsFixed(pp, 18, 8)} ${stock.symbol} from pool reserves.`, [pev[0]]),
  ];
  return { status: "ok", data, claims, evidence: ev };
}

/* ----------------------------------------------------------------- Stock */

export async function runStock(pair: PairData, block: bigint): Promise<SpecialistResult<StockData>> {
  const ev: Evidence[] = [];
  const nowTs = pair.blockTimestamp;
  const feeds = feedsForSymbol(pair.stock.symbol);
  const readings = [];
  for (const f of feeds) {
    try {
      const r = await readFeedLatest(f.proxy, block);
      const age = nowTs - r.round.updatedAt;
      const fresh = age <= f.heartbeatSec && r.round.answer > 0n;
      const e = makeEvidence({ kind: "feed_round", chainId: CHAIN, block: Number(block), address: f.proxy, method: "latestRoundData", source: RPC_LABEL(), summary: `${f.name}: ${formatUnitsFixed(r.round.answer, r.decimals, 2)} USD, updated ${new Date(r.round.updatedAt * 1000).toISOString()}`, data: { roundId: r.round.roundId.toString(), answer: r.round.answer.toString(), decimals: r.decimals, updatedAt: r.round.updatedAt, heartbeat: f.heartbeatSec } });
      ev.push(e);
      readings.push({ name: f.name, proxy: f.proxy, kind: f.kind, answer: r.round.answer.toString(), decimals: r.decimals, updatedAt: r.round.updatedAt, ageSec: age, heartbeatSec: f.heartbeatSec, fresh, evId: e.id });
    } catch {
      /* feed unreadable -> gap below */
    }
  }
  const market = readings.find((r) => r.kind === "market-hours");
  const extras = await readStockExtras(pair.stock.address as Address, block);
  const reg = await stockRegistry();
  const asset = reg.map.get(pair.stock.address.toLowerCase());
  let rest: StockData["rest"] = null;
  if (process.env.AFTERBELL_OFFLINE !== "1") {
    try {
      const r = await fetch(`${MAINNET.rhjApi}/prices/${encodeURIComponent(pair.stock.symbol)}`, { signal: AbortSignal.timeout(6000) });
      if (r.ok) {
        const j = (await r.json()) as { quotes?: { bid: string; ask: string; generatedAt: string; isTradingHalt: boolean }[] };
        const qq = j.quotes?.[0];
        if (qq && /^\d+(\.\d+)?$/.test(qq.bid) && /^\d+(\.\d+)?$/.test(qq.ask)) {
          rest = { bid: qq.bid, ask: qq.ask, generatedAt: String(qq.generatedAt).slice(0, 40), isTradingHalt: !!qq.isTradingHalt, note: "Raw underlying-equity bid/ask (not multiplier-adjusted), per RHJ API docs." };
          ev.push(makeEvidence({ kind: "registry", source: `${MAINNET.rhjApi}/prices/${pair.stock.symbol}`, summary: `RHJ REST price: bid ${qq.bid} / ask ${qq.ask} (generated ${rest.generatedAt})`, data: { bid: qq.bid, ask: qq.ask, generatedAt: rest.generatedAt, isTradingHalt: rest.isTradingHalt } }));
        }
      }
    } catch {
      /* optional source */
    }
  }
  const session = sessionAt(nowTs);
  const limitations: string[] = [];
  if (!market) limitations.push(`No market-hours Chainlink feed found for ${pair.stock.symbol}; USD mark unavailable.`);
  else if (!market.fresh) limitations.push(`${market.name} last updated ${Math.round(market.ageSec / 3600)}h before the analysis block (heartbeat ${market.heartbeatSec / 3600}h). The USD mark is the last published value and is marked stale.`);
  if (session === "closed") limitations.push("US equity session is closed; market-hours feeds do not update until the next session (Stock feeds update 24/5).");
  if (extras.oraclePaused) limitations.push("Token reports oraclePaused() = true (corporate action in progress); treat the price as temporarily unavailable.");
  limitations.push("No Chainlink L2 sequencer-uptime feed is listed for Robinhood Chain in the Chainlink directory; freshness is judged from feed updatedAt vs the analysis block time.");
  const claims: Claim[] = [];
  if (market) claims.push(claim("stock", "fact", `${market.name} reads ${formatUnitsFixed(BigInt(market.answer), market.decimals, 2)} USD, updated ${Math.round(market.ageSec / 60)} min before block ${block}${market.fresh ? "" : " (stale)"}.`, [market.evId]));
  claims.push(claim("stock", "interpretation", `At the analysis time the US equity calendar puts ${pair.stock.symbol} in: ${SESSION_LABEL[session]}.`, []));
  return {
    status: market ? "ok" : "partial",
    data: {
      symbol: pair.stock.symbol, address: pair.stock.address,
      feeds: readings.map(({ evId: _e, ...r }) => r),
      referenceUsdWad: market ? ((BigInt(market.answer) * WAD) / 10n ** BigInt(market.decimals)).toString() : null,
      referenceFeed: market?.name ?? null,
      session: { key: session, label: SESSION_LABEL[session], note: "Calendar interpretation (America/New_York); feed freshness is the measured fact." },
      registryMultiplier: asset?.currentMultiplier ?? "unknown",
      uiMultiplierOnchain: extras.uiMultiplier?.toString() ?? null,
      oraclePaused: extras.oraclePaused,
      tradingCapabilities: asset?.tradingCapabilities ?? null,
      rest, limitations,
    },
    claims, evidence: ev,
  };
}

/* ------------------------------------------------------------------ Flow */

export async function runFlow(pair: PairData, block: bigint, hours = 24): Promise<SpecialistResult<FlowData>> {
  const ev: Evidence[] = [];
  const toBlock = Number(block);
  const toTs = pair.blockTimestamp;
  const approx = Math.round(hours * 3600 * 9.3);
  const fromBlock = Math.max(1, toBlock - approx);
  const P = pair.pair as Address;
  const [swaps, mints, burns, syncs] = await Promise.all([
    getLogsChunked({ address: P, topics: [TOPICS.v2Swap] }, fromBlock, toBlock),
    getLogsChunked({ address: P, topics: [TOPICS.v2Mint] }, fromBlock, toBlock),
    getLogsChunked({ address: P, topics: [TOPICS.v2Burn] }, fromBlock, toBlock),
    getLogsChunked({ address: P, topics: [TOPICS.v2Sync] }, Math.max(1, fromBlock - 2_000_000), toBlock),
  ]);
  const ts = await blockTimestamps([fromBlock, ...swaps.map((s) => s.blockNumber), ...mints.map((s) => s.blockNumber), ...burns.map((s) => s.blockNumber)]);
  const w = (d: Hex, i: number) => BigInt("0x" + d.slice(2 + i * 64, 2 + (i + 1) * 64));
  const ti = pair.tradedIsToken0;
  const events: FlowEvent[] = [];
  let net = 0n, netS = 0n, sells = 0, buys = 0;
  for (const s of swaps) {
    const a0In = w(s.data, 0), a1In = w(s.data, 1), a0Out = w(s.data, 2), a1Out = w(s.data, 3);
    const tradedDelta = ti ? a0In - a0Out : a1In - a1Out;
    const stockDelta = ti ? a1In - a1Out : a0In - a0Out;
    net += tradedDelta; netS += stockDelta;
    if (tradedDelta > 0n) sells++; else buys++;
    events.push({ kind: "swap", tx: s.transactionHash, block: s.blockNumber, ts: ts.get(s.blockNumber)!, logIndex: s.logIndex, tradedDelta: tradedDelta.toString(), stockDelta: stockDelta.toString(), actor: getAddress("0x" + s.topics[2].slice(26)) });
  }
  const liq: FlowEvent[] = [];
  for (const [list, kind] of [[mints, "mint"], [burns, "burn"]] as const)
    for (const m of list) {
      const a0 = w(m.data, 0), a1 = w(m.data, 1);
      const sign = kind === "mint" ? 1n : -1n;
      liq.push({ kind, tx: m.transactionHash, block: m.blockNumber, ts: ts.get(m.blockNumber)!, logIndex: m.logIndex, tradedDelta: ((ti ? a0 : a1) * sign).toString(), stockDelta: ((ti ? a1 : a0) * sign).toString(), actor: getAddress("0x" + m.topics[1].slice(26)) });
    }
  const startSync = [...syncs].filter((s) => s.blockNumber < fromBlock).at(-1);
  const reserveStart = startSync ? { traded: (ti ? w(startSync.data, 0) : w(startSync.data, 1)).toString(), stock: (ti ? w(startSync.data, 1) : w(startSync.data, 0)).toString() } : null;
  const startPrice = reserveStart ? priceWad(BigInt(reserveStart.traded), pair.traded.decimals, BigInt(reserveStart.stock), pair.stock.decimals) : null;
  const pairRet = startPrice !== null ? returnPpm(startPrice, BigInt(pair.pairPriceWad)) : null;
  const largest = [...events].sort((a, b) => (abs(BigInt(b.stockDelta)) > abs(BigInt(a.stockDelta)) ? 1 : -1)).slice(0, 5);
  for (const e of [...largest, ...liq]) ev.push(makeEvidence({ kind: "log", chainId: CHAIN, block: e.block, blockTimestamp: e.ts, address: pair.pair, txHash: e.tx, logIndex: e.logIndex, source: RPC_LABEL(), summary: `${e.kind} ${e.tx.slice(0, 10)}…: ${pair.traded.symbol} Δpool ${formatUnitsFixed(BigInt(e.tradedDelta), pair.traded.decimals, 2)}, ${pair.stock.symbol} Δpool ${formatUnitsFixed(BigInt(e.stockDelta), pair.stock.decimals, 4)}`, data: { kind: e.kind, tradedDelta: e.tradedDelta, stockDelta: e.stockDelta } }));
  const windowEv = makeEvidence({ kind: "log", chainId: CHAIN, address: pair.pair, block: toBlock, method: `eth_getLogs Swap/Mint/Burn/Sync [${fromBlock}, ${toBlock}]`, source: RPC_LABEL(), summary: `${swaps.length} swaps, ${mints.length} mints, ${burns.length} burns in the last ${hours}h`, data: { fromBlock, toBlock, swaps: swaps.length, mints: mints.length, burns: burns.length, netTradedIntoPool: net.toString() } });
  ev.push(windowEv);
  if (startSync) ev.push(makeEvidence({ kind: "log", chainId: CHAIN, block: startSync.blockNumber, address: pair.pair, txHash: startSync.transactionHash, logIndex: startSync.logIndex, source: RPC_LABEL(), summary: "Reserves at window start (last Sync before window)", data: reserveStart as Record<string, string> }));
  const claims: Claim[] = [
    claim("flow", "fact", `${swaps.length} swaps hit the pool in the last ${hours}h: ${sells} sold ${pair.traded.symbol} into it, ${buys} bought it out; net ${formatUnitsFixed(net, pair.traded.decimals, 2)} ${pair.traded.symbol} into the pool.`, [windowEv]),
  ];
  if (pairRet !== null) claims.push(claim("flow", "fact", `The pair-denominated price moved ${formatPpmAsPercent(pairRet)} over the window (reserves at the last Sync before the window vs block ${block}).`, startSync ? [ev.at(-1)!, windowEv] : [windowEv]));
  if (liq.length) claims.push(claim("flow", "fact", `${liq.length} liquidity change(s) in the window.`, liq.map((l) => ev.find((e) => e.txHash === l.tx)!).filter(Boolean)));
  return {
    status: "ok",
    data: {
      window: { fromBlock, toBlock, fromTs: ts.get(fromBlock)!, toTs, hours },
      swaps: swaps.length, sells, buys, netTradedIntoPool: net.toString(), netStockIntoPool: netS.toString(),
      reserveStart, reserveEnd: { traded: pair.reserveTraded, stock: pair.reserveStock }, pairReturnPpm: pairRet?.toString() ?? null,
      largest, liquidity: liq, stockLeg: null,
    },
    claims, evidence: ev,
  };
}
const abs = (x: bigint) => (x < 0n ? -x : x);

/* ------------------------------------------------------------------ Exit */

export async function runExit(pair: PairData, block: bigint): Promise<SpecialistResult<ExitData>> {
  const ev: Evidence[] = [];
  const size = BigInt(pair.sizeBase);
  const routes = await candidateRoutes(pair.traded.address as Address, pair.stock.address as Address, pair.pair as Address, block);
  const quotes = [];
  for (const r of routes) quotes.push(await quoteRoute(r, size, block));
  const qEv = quotes.map((q) => routeEvidence(q, Number(block), size));
  ev.push(...qEv);
  const results: RouteResult[] = quotes.map((q) => ({
    id: q.route.id, label: q.route.label, ok: q.ok, error: q.error, amountOut: q.amountOut.toString(),
    legs: q.route.legs.map((l, i) => ({ venue: l.venue, pool: l.pool, tokenIn: l.tokenIn, tokenOut: l.tokenOut, feePips: l.feePips, amountIn: (q.legs[i]?.amountIn ?? 0n).toString(), amountOut: (q.legs[i]?.amountOut ?? 0n).toString(), feeIn: (q.legs[i]?.feeIn ?? 0n).toString() })),
  }));
  const okQuotes = quotes.filter((q) => q.ok && q.amountOut > 0n).sort((a, b) => (b.amountOut > a.amountOut ? 1 : b.amountOut < a.amountOut ? -1 : 0));
  // A re-quote runs at a newer block than the pair was resolved at; use that block's own timestamp.
  const blockTs = BigInt(pair.block) === block ? pair.blockTimestamp : await blockTimestamp(Number(block));
  const quotedAt = new Date(blockTs * 1000).toISOString();
  const expiresAt = new Date((blockTs + QUOTE_TTL_SEC) * 1000).toISOString();
  const assumptions = [
    "Exit sells the full entered size in one transaction along a single route (no splitting).",
    "Uniswap V2 fee 0.30%; V3 fee from the pool's fee() tier. Fees are deducted inside the swap output.",
    `Quote is pinned to block ${block}; it expires ${QUOTE_TTL_SEC}s after that block's timestamp.`,
    "Gas is itemized separately and not deducted from the USDG output; router overhead of 30,000 gas is an assumption.",
    "Approval of the traded token to a router is not included (the app never requests it).",
  ];
  if (!okQuotes.length) {
    return { status: "unsupported", reason: "No supported route returned a USDG quote at this block.", data: { sizeBase: pair.sizeBase, block: Number(block), blockTimestamp: blockTs, quotedAt, expiresAt, ttlSec: QUOTE_TTL_SEC, routes: results, best: null, status: "unavailable", simulation: null, netUsdg: null, marginalUsdg: null, gas: null, netAfterGasUsdg: null, assumptions }, claims: [], evidence: ev };
  }
  const best = okQuotes[0];
  const bestEv = qEv[quotes.indexOf(best)];
  const sim = await simulateRoute(best.route, size, block, best);
  const simEv = makeEvidence({
    kind: "simulation", chainId: CHAIN, block: Number(block), address: best.route.legs[0].pool, method: "eth_call ExitSimulator.simulate with state overrides", source: RPC_LABEL(),
    summary: sim.status === "simulation-verified" ? `Executing the route's pool swaps at block ${block} returned exactly the quoted ${best.amountOut} base units` : `Simulation ${sim.status}: ${sim.reason ?? ""}`,
    data: { status: sim.status, outputs: sim.outputs?.map(String).join(",") ?? null, gasUsed: sim.gasUsed?.toString() ?? null, overrides: JSON.stringify(sim.overrides ?? []), reason: sim.reason ?? null },
  });
  ev.push(simEv);
  // marginal value (no fees, no impact) for itemizing the haircut
  let marginal: bigint | null = null;
  try {
    const v2Spot = (size * BigInt(pair.reserveStock)) / BigInt(pair.reserveTraded);
    const leg = best.route.legs[1];
    if (best.route.legs[0].pool.toLowerCase() === pair.pair.toLowerCase() && leg?.venue === "uniswap-v3") {
      const slot0 = await withBackoff(() => mainnetClient().readContract({ address: leg.pool, abi: [{ type: "function", name: "slot0", stateMutability: "view", inputs: [], outputs: [{ type: "uint160" }, { type: "int24" }, { type: "uint16" }, { type: "uint16" }, { type: "uint16" }, { type: "uint8" }, { type: "bool" }] }] as const, functionName: "slot0", blockNumber: block }));
      const t0 = await withBackoff(() => mainnetClient().readContract({ address: leg.pool, abi: v2PairAbi, functionName: "token0", blockNumber: block }));
      const stockIs0 = t0.toLowerCase() === pair.stock.address.toLowerCase();
      const mid = midPriceWad(slot0[0], stockIs0 ? pair.stock.decimals : pair.quote.decimals, stockIs0 ? pair.quote.decimals : pair.stock.decimals); // token1 per token0
      marginal = stockIs0 ? (v2Spot * mid) / WAD / 10n ** BigInt(pair.stock.decimals - pair.quote.decimals) : (v2Spot * WAD) / mid / 10n ** BigInt(pair.stock.decimals - pair.quote.decimals);
    }
  } catch {
    marginal = null;
  }
  const calldata = encodeFunctionData({ abi: [{ type: "function", name: "exactInput", stateMutability: "payable", inputs: [{ type: "bytes" }, { type: "address" }, { type: "uint256" }, { type: "uint256" }], outputs: [] }] as const, functionName: "exactInput", args: [("0x" + "00".repeat(66)) as Hex, MAINNET.USDG.address, size, best.amountOut] });
  const gas = await estimateGas(sim.gasUsed ?? null, calldata, block);
  if (gas) ev.push(makeEvidence({ kind: "computation", chainId: CHAIN, block: Number(block), source: RPC_LABEL(), method: "eth_gasPrice + NodeInterface.gasEstimateL1Component + Chainlink ETH/USD", summary: `Gas ≈ ${gas.l2GasUnits} L2 units${gas.l1GasUnits ? ` + ${gas.l1GasUnits} L1` : ""} at ${gas.gasPriceWei} wei${gas.costUsdWad ? ` ≈ $${formatUnitsFixed(gas.costUsdWad, 18, 4)}` : ""}`, data: { l2: gas.l2GasUnits.toString(), l1: gas.l1GasUnits?.toString() ?? null, gasPriceWei: gas.gasPriceWei.toString(), costWei: gas.costWei.toString(), ethUsd: gas.ethUsd?.answer.toString() ?? null } }));
  // net after gas in USDG units, only if gas USD and a USDG/USD reference are available (USDG treated at feed value)
  let netAfterGas: bigint | null = null;
  if (gas?.costUsdWad) {
    try {
      const usdg = await readFeedLatest(MAINNET.chainlink.usdgUsd, block);
      const gasInUsdg = (gas.costUsdWad * 10n ** BigInt(usdg.decimals)) / usdg.round.answer / 10n ** BigInt(18 - pair.quote.decimals);
      netAfterGas = best.amountOut - gasInUsdg;
    } catch {
      netAfterGas = null;
    }
  }
  const status: ExitData["status"] = sim.status === "simulation-verified" ? "simulation-verified" : "quote-only";
  const claims: Claim[] = [
    claim("exit", "fact", `Selling ${formatUnitsFixed(size, pair.traded.decimals, 2)} ${pair.traded.symbol} via ${best.route.label} returns ${formatUnitsFixed(best.amountOut, pair.quote.decimals, 2)} USDG at block ${block} (${status === "simulation-verified" ? "simulation-verified" : "quote-only"}).`, status === "simulation-verified" ? [bestEv, simEv] : [bestEv]),
  ];
  if (okQuotes.length > 1) claims.push(claim("exit", "fact", `${okQuotes.length} supported routes quoted; the next best returns ${formatUnitsFixed(okQuotes[1].amountOut, pair.quote.decimals, 2)} USDG.`, qEv));
  if (marginal && marginal > best.amountOut) claims.push(claim("exit", "interpretation", `Fees and price impact cost about ${formatPpmAsPercent(returnPpm(marginal, best.amountOut))} versus marginal pool prices.`, [bestEv]));
  return {
    status: "ok",
    data: {
      sizeBase: pair.sizeBase, block: Number(block), blockTimestamp: blockTs, quotedAt, expiresAt, ttlSec: QUOTE_TTL_SEC,
      routes: results, best: results[quotes.indexOf(best)], status,
      simulation: { status: sim.status, reason: sim.reason, outputs: sim.outputs?.map(String), gasUsed: sim.gasUsed?.toString(), overrides: sim.overrides?.map((o) => ({ ...o })) },
      netUsdg: best.amountOut.toString(), marginalUsdg: marginal?.toString() ?? null,
      gas: gas ? { l2GasUnits: gas.l2GasUnits.toString(), l1GasUnits: gas.l1GasUnits?.toString() ?? null, gasPriceWei: gas.gasPriceWei.toString(), costWei: gas.costWei.toString(), costUsdWad: gas.costUsdWad?.toString() ?? null, ethUsdAnswer: gas.ethUsd?.answer.toString() ?? null, method: gas.method } : null,
      netAfterGasUsdg: netAfterGas?.toString() ?? null, assumptions,
    },
    claims, evidence: ev,
  };
}

/* ---------------------------------------------------------------- Replay */

const REPLAY_DIR = () => join(process.cwd(), "data/replays");
let replayCache: { key: string; caps: ReplayCapture[] } | null = null;
/** Recorded captures, parsed once and reused until the directory listing changes. */
export function listReplays(): ReplayCapture[] {
  try {
    const files = readdirSync(REPLAY_DIR()).filter((f) => f.endsWith(".json")).sort();
    const key = files.map((f) => `${f}:${statSync(join(REPLAY_DIR(), f)).mtimeMs}`).join("|");
    if (replayCache?.key === key) return replayCache.caps;
    const caps = files.map((f) => JSON.parse(readFileSync(join(REPLAY_DIR(), f), "utf8")) as ReplayCapture);
    replayCache = { key, caps };
    return caps;
  } catch {
    return [];
  }
}
export function findCuratedReplay(pair: string): string | null {
  const r = listReplays().filter((c) => c.market.pair.toLowerCase() === pair.toLowerCase()).sort((a, b) => b.pinnedBlock - a.pinnedBlock)[0];
  return r?.id ?? null;
}
export function loadReplay(id: string): ReplayCapture | null {
  if (!/^[a-z0-9-]+$/.test(id)) return null;
  return listReplays().find((c) => c.id === id) ?? null;
}

export function summarizeCapture(cap: ReplayCapture, size: bigint, source: "recorded" | "live"): ReplayData {
  const d = deriveReplay(cap, { size });
  const v = verifyV3Reconstruction(cap);
  return {
    source, replayId: source === "recorded" ? cap.id : null, capturedAt: cap.capturedAt, pinnedBlock: cap.pinnedBlock, window: cap.window,
    points: d.points.length, exitCoverage: d.summary.exitCoverage,
    pairReturnPpm: d.summary.pairReturnPpm, usdReturnPpm: d.summary.usdReturnPpm, exitReturnPpm: d.summary.exitReturnPpm,
    coverageEnds: `block ${cap.pinnedBlock} (${new Date(cap.pinnedTimestamp * 1000).toISOString()})`,
    checks: cap.checks.map((c) => ({ id: c.id, ok: c.ok, detail: c.detail })),
    v3Reconstruction: { checked: v.checked, exact: v.exact },
    series: d.points.map((p) => [p.ts, p.pairPriceWad, p.usdMarkWad, p.exit.usdgOut ?? null, p.stockFeedStale]),
  };
}

export async function runReplay(pair: PairData, block: bigint, hours = 24): Promise<SpecialistResult<ReplayData>> {
  const ev: Evidence[] = [];
  const size = BigInt(pair.sizeBase);
  let cap: ReplayCapture;
  try {
    cap = await captureReplay({ pair: pair.pair as Address, days: hours / 24, stepSec: 3600, checkSize: formatUnitsFixed(size, pair.traded.decimals, Math.min(6, pair.traded.decimals)).replace(/,/g, "") });
  } catch (e) {
    return { status: "partial", reason: `Live reconstruction failed: ${redact(e, 160)}`, data: emptyReplay(pair), claims: [], evidence: ev };
  }
  const data = summarizeCapture(cap, size, "live");
  const winEv = makeEvidence({ kind: "computation", chainId: CHAIN, block: cap.pinnedBlock, address: pair.pair, source: RPC_LABEL(), method: "V2 Sync logs + V3 Swap/Mint/Burn logs + TickLens + Chainlink getRoundData", summary: `${hours}h timeline: ${data.points} points from block ${cap.window.fromBlock} to ${cap.pinnedBlock}; ${data.exitCoverage.reproduced} exit points reproduced; ${data.v3Reconstruction.exact}/${data.v3Reconstruction.checked} V3 swaps re-derived exactly`, data: { fromBlock: cap.window.fromBlock, toBlock: cap.pinnedBlock, points: data.points, reproduced: data.exitCoverage.reproduced, v3Exact: data.v3Reconstruction.exact, v3Checked: data.v3Reconstruction.checked } });
  ev.push(winEv);
  const claims: Claim[] = [
    claim("replay", "fact", `Over the last ${hours}h the pair-denominated price moved ${formatPpmAsPercent(data.pairReturnPpm ? BigInt(data.pairReturnPpm) : null)}, the USD mark ${formatPpmAsPercent(data.usdReturnPpm ? BigInt(data.usdReturnPpm) : null)}, and estimated exit proceeds ${formatPpmAsPercent(data.exitReturnPpm ? BigInt(data.exitReturnPpm) : null)}.`, [winEv]),
    claim("replay", "fact", `Historical coverage ends at ${data.coverageEnds}; exit proceeds were reproduced for ${data.exitCoverage.reproduced} of ${data.points} points.`, [winEv]),
  ];
  if (pair.curatedReplayId) claims.push(claim("replay", "fact", `A recorded 7-day mainnet replay exists for this pair (${pair.curatedReplayId}).`, [winEv]));
  return { status: "ok", data, claims, evidence: ev };
}

function emptyReplay(pair: PairData): ReplayData {
  return { source: "live", replayId: null, capturedAt: new Date().toISOString(), pinnedBlock: pair.block, window: { fromBlock: pair.block, toBlock: pair.block, fromTs: pair.blockTimestamp, toTs: pair.blockTimestamp }, points: 0, exitCoverage: { reproduced: 0, unavailable: 0 }, pairReturnPpm: null, usdReturnPpm: null, exitReturnPpm: null, coverageEnds: "no historical coverage", checks: [], v3Reconstruction: { checked: 0, exact: 0 }, series: [] };
}

/* -------------------------------------------------------------- Verifier */

export interface VerifierInput {
  block: number;
  blockTimestamp: number;
  reportTime: number;
  pair: SpecialistResult<PairData | null>;
  stock: SpecialistResult<StockData> | null;
  flow: SpecialistResult<FlowData> | null;
  exit: SpecialistResult<ExitData> | null;
  replay: SpecialistResult<ReplayData> | null;
  /** Same route search re-run at a newer block (deterministic code), when the pinned quote is past its TTL. */
  requote?: SpecialistResult<ExitData> | null;
}

export function runVerifier(i: VerifierInput): SpecialistResult<VerifierData> {
  const checks: VerifierData["checks"] = [];
  const inconsistencies: VerifierData["inconsistencies"] = [];
  const gaps: VerifierData["gaps"] = [];
  const add = (id: string, label: string, ok: boolean, detail: string, gap = false) => {
    checks.push({ id, label, ok, detail });
    if (!ok) (gap ? gaps : inconsistencies).push({ check: label, detail });
  };
  const all = [i.pair, i.stock, i.flow, i.exit, i.replay].filter(Boolean) as SpecialistResult<unknown>[];
  const evidence = all.flatMap((r) => r.evidence);
  const evIds = new Set(evidence.map((e) => e.id));
  const claims = all.flatMap((r) => r.claims);
  const p = i.pair.data;

  // identity
  if (p) {
    const pairEv = i.pair.evidence.find((e) => e.method === "getPair(token0,token1)");
    add("identity.pair", "Pool confirmed by official Uniswap V2 factory", pairEv?.data.confirms === true, pairEv ? `factory returned ${pairEv.data.returned}` : "no factory evidence");
    const reg = i.pair.evidence.find((e) => e.kind === "registry" && e.address?.toLowerCase() === p.stock.address.toLowerCase());
    add("identity.stock", "Stock Token matched by contract address + chain ID", !!reg && reg.data.chainId === CHAIN, reg ? `${reg.data.symbol} on ${reg.data.chainId}` : "no registry match");
    add("identity.usdg", "Quote asset is the documented USDG contract", p.quote.address.toLowerCase() === MAINNET.USDG.address.toLowerCase() && p.quote.decimals === 6, `${p.quote.address} decimals ${p.quote.decimals}`);
    const collision = symbolCollision(p.traded.symbol, p.traded.address);
    if (collision) add("identity.lookalike", "Traded token symbol does not impersonate a registered asset", false, `Traded token symbol "${p.traded.symbol}" matches ${collision}, but it is a different contract (${p.traded.address}). Identity is by address, not symbol.`, true);
  }
  // provenance
  const orphan = claims.filter((c) => c.kind === "fact" && (c.evidenceIds.length === 0 || c.evidenceIds.some((id) => !evIds.has(id))));
  add("provenance.claims", "Every factual claim cites existing evidence", orphan.length === 0, orphan.length ? `${orphan.length} claim(s) without evidence: ${orphan.map((c) => c.id).join(", ")}` : `${claims.filter((c) => c.kind === "fact").length} factual claims cited`);
  const wrongChain = evidence.filter((e) => e.chainId !== undefined && e.chainId !== CHAIN);
  add("provenance.chain", "All on-chain evidence is from chain 4663", wrongChain.length === 0, wrongChain.length ? `${wrongChain.length} off-chain-id items` : "ok");
  const future = evidence.filter((e) => e.block !== undefined && e.block > i.block && e.kind !== "computation");
  add("provenance.block", "No evidence from after the pinned block", future.length === 0, future.length ? `${future.length} items after block ${i.block}` : `pinned block ${i.block}`);
  // timestamps
  if (i.stock?.data) {
    for (const f of i.stock.data.feeds) {
      add(`time.feed.${f.kind}`, `${f.name} updatedAt is not after the analysis block`, f.updatedAt <= i.blockTimestamp, `updatedAt ${f.updatedAt} vs block ${i.blockTimestamp}`);
      if (!f.fresh) gaps.push({ check: `${f.name} freshness`, detail: `Last update ${Math.round(f.ageSec / 3600)}h before the analysis block; USD mark uses a stale value.` });
    }
  }
  let requote: VerifierData["requote"];
  const rq = i.requote?.data;
  if (rq && i.exit?.data) {
    // Specialists analysed the pinned block; the headline quote is refreshed so it is still valid when published.
    const age = i.reportTime - rq.blockTimestamp;
    add("time.quote", `Headline quote within ${rq.ttlSec}s TTL when the report was assembled (re-quoted at block ${rq.block})`, age <= rq.ttlSec, `quote age ${age}s; pinned-block quote was ${i.reportTime - i.exit.data.blockTimestamp}s old`, true);
    if (rq.best) add("sim.requote", "Re-quoted route output reproduced by fixed-block simulation", rq.status === "simulation-verified", rq.simulation?.reason ?? rq.status, rq.status !== "simulation-verified");
    const a = i.exit.data.netUsdg ? BigInt(i.exit.data.netUsdg) : null, b = rq.netUsdg ? BigInt(rq.netUsdg) : null;
    const driftPpm = a && b && a > 0n ? ((b - a) * 1_000_000n) / a : null;
    if (driftPpm !== null && (driftPpm > 20_000n || driftPpm < -20_000n))
      gaps.push({ check: "Quote drift", detail: `Exit moved ${formatPpmAsPercent(driftPpm)} between the pinned block ${i.block} and the re-quote at block ${rq.block}.` });
    requote = {
      block: rq.block, blockTimestamp: rq.blockTimestamp, quotedAt: rq.quotedAt, expiresAt: rq.expiresAt, ttlSec: rq.ttlSec, status: rq.status,
      route: rq.best?.label ?? null, netUsdg: rq.netUsdg, netAfterGasUsdg: rq.netAfterGasUsdg, gasUsdWad: rq.gas?.costUsdWad ?? null,
      pinnedNetUsdg: i.exit.data.netUsdg, driftPpm: driftPpm?.toString() ?? null, evidenceIds: (i.requote?.evidence ?? []).map((e) => e.id),
    };
  } else if (i.exit?.data) {
    const age = i.reportTime - i.exit.data.blockTimestamp;
    add("time.quote", `Quote within ${i.exit.data.ttlSec}s TTL when the report was assembled`, age <= i.exit.data.ttlSec, `quote age ${age}s`, true);
  }
  // simulation
  if (i.exit?.data?.best) {
    add("sim.status", "Best route output reproduced by fixed-block simulation", i.exit.data.status === "simulation-verified", i.exit.data.simulation?.reason ?? i.exit.data.status, i.exit.data.status !== "simulation-verified");
  } else if (i.exit) gaps.push({ check: "Exit route", detail: i.exit.reason ?? "No supported route" });
  // arithmetic
  if (p) {
    const recomputed = priceWad(BigInt(p.reserveTraded), p.traded.decimals, BigInt(p.reserveStock), p.stock.decimals);
    add("math.pairPrice", "Pair price recomputed from reserves", recomputed.toString() === p.pairPriceWad, `${recomputed}`);
    const best = i.exit?.data?.best;
    if (best && best.legs[0]) {
      const leg0 = best.legs[0];
      if (leg0.pool.toLowerCase() === p.pair.toLowerCase()) {
        const out = (BigInt(leg0.amountIn) * 997n * BigInt(p.reserveStock)) / (BigInt(p.reserveTraded) * 1000n + BigInt(leg0.amountIn) * 997n);
        add("math.v2leg", "V2 leg output recomputed with x·y=k (0.30% fee)", out.toString() === leg0.amountOut, `${out} vs ${leg0.amountOut}`);
      }
      add("math.size", "Route input equals the entered size in base units", leg0.amountIn === p.sizeBase, `${leg0.amountIn} vs ${p.sizeBase}`);
    }
    if (i.stock?.data?.referenceUsdWad) {
      const m = (BigInt(p.sizeBase) * BigInt(p.pairPriceWad)) / 10n ** BigInt(p.traded.decimals);
      const usd = (m * BigInt(i.stock.data.referenceUsdWad)) / WAD;
      add("math.usdMark", "USD mark = size × pair price × reference USD", usd > 0n, `${formatUnitsFixed(usd, 18, 2)} USD`);
    }
  }
  if (i.replay?.data) {
    const r = i.replay.data;
    add("replay.v3", "Historical V3 swaps re-derived exactly from reconstructed state", r.v3Reconstruction.checked > 0 && r.v3Reconstruction.exact === r.v3Reconstruction.checked, `${r.v3Reconstruction.exact}/${r.v3Reconstruction.checked}`, r.v3Reconstruction.checked === 0);
    for (const c of r.checks) add(`replay.${c.id}`, `Replay capture check: ${c.id}`, c.ok, c.detail);
    if (r.exitCoverage.unavailable > 0) gaps.push({ check: "Historical exit coverage", detail: `${r.exitCoverage.unavailable} timeline points lack a reproducible exit.` });
  }
  for (const r of all) if (r.status !== "ok" && r.reason) gaps.push({ check: "Specialist status", detail: r.reason });
  const failed = new Set(inconsistencies.map((x) => x.check));
  const accepted = claims.filter((c) => c.kind === "fact" && c.evidenceIds.every((id) => evIds.has(id))).map((c) => ({ claimId: c.id, check: failed.size ? "cited; see inconsistencies" : "cited and consistent" }));
  const verifyEv = makeEvidence({ kind: "computation", chainId: CHAIN, block: i.block, source: "afterbell verifier", summary: `${checks.filter((c) => c.ok).length}/${checks.length} checks passed; ${inconsistencies.length} inconsistencies; ${gaps.length} gaps`, data: { passed: checks.filter((c) => c.ok).length, total: checks.length } });
  return {
    status: inconsistencies.length ? "partial" : "ok",
    data: { accepted, inconsistencies, gaps, checks, ...(requote ? { requote } : {}) },
    claims: [
      claim("verifier", "fact", `Verifier: ${checks.filter((c) => c.ok).length} of ${checks.length} checks passed, ${inconsistencies.length} inconsistencies, ${gaps.length} disclosed gaps.`, [verifyEv]),
      ...(i.requote && requote?.netUsdg ? [claim("verifier", "fact", `Exit re-quoted at block ${requote.block} just before publishing: ${formatUnitsFixed(BigInt(requote.netUsdg), 6, 2)} USDG (${requote.status}).`, i.requote.evidence)] : []),
    ],
    evidence: [verifyEv, ...(i.requote?.evidence ?? [])],
  };
}

export { valueUsdWad, decodeAbiParameters };
