/**
 * Live exit estimation into USDG: route enumeration, deterministic quotes,
 * fixed-block simulation (eth_call + state overrides) and itemized gas.
 */
import { decodeFunctionResult, encodeAbiParameters, encodeFunctionData, keccak256, numberToHex, pad, type Address, type Hex } from "viem";
import artifacts from "@/lib/contracts/artifacts.json";
import { chainClient, withBackoff } from "@/lib/chain/rpc";
import { erc20Abi, nodeInterfaceAbi } from "@/lib/chain/abis";
import { quoteV3Single, readFeedLatest, readV2Pair, v2GetPair, v3GetPool, RPC_LABEL } from "@/lib/chain/readers";
import { DEFAULT_CHAIN, type ChainProfile } from "@/lib/config/chains";
import { getAmountOutV2, v2FeePaid, v2SpotOut } from "./v2math";
import { liquidV4Pools, quoteV4Path, quoteV4Single, NATIVE, type V4PoolKey } from "./v4";
import { makeEvidence, type Evidence } from "@/lib/report/evidence";
import { redact } from "@/lib/redact";

export const SIM_ADDRESS = "0x00000000000000000000000000000000afbe11ab" as Address;
const SIM_ABI = artifacts.ExitSimulator.abi as typeof artifacts.ExitSimulator.abi;
const SIM_CODE = artifacts.ExitSimulator.deployedBytecode as Hex;

export interface RouteLegSpec {
  venue: "uniswap-v2" | "uniswap-v3" | "uniswap-v4";
  /** Pool contract; for V4 this is the PoolManager and `v4.id` identifies the pool. */
  pool: Address;
  tokenIn: Address;
  tokenOut: Address;
  feePips: number;
  /** V4 pool key. `keyFee` is the raw PoolKey fee (may be the dynamic-fee flag); `feePips` is the current LP fee. */
  v4?: { id: Hex; keyFee: number; dynamicFee: boolean; tickSpacing: number; hooks: Address; currency0: Address; currency1: Address };
}
export interface RouteSpec {
  id: string;
  label: string;
  legs: RouteLegSpec[];
}
export interface LegQuote {
  amountIn: bigint;
  amountOut: bigint;
  feeIn: bigint;
  /** output at marginal price with no fee/impact — for itemizing impact */
  spotOut: bigint | null;
  gasEstimate: bigint | null;
}
export interface RouteQuote {
  route: RouteSpec;
  ok: boolean;
  error?: string;
  legs: LegQuote[];
  amountOut: bigint;
}


/** Enumerate supported routes from `traded` to USDG (narrow, explicit set). */
export async function candidateRoutes(traded: Address, stock: Address, pair: Address, block: bigint, ch: ChainProfile = DEFAULT_CHAIN): Promise<RouteSpec[]> {
  const USDG = ch.quote.address, WETH = ch.wrappedNative.address;
  const routes: RouteSpec[] = [];
  const fees = [100, 500, 3000, 10000];
  const stockPools = (await Promise.all(fees.map(async (f) => ({ f, pool: await v3GetPool(stock, USDG, f, block, ch) })))).filter((x) => x.pool);
  for (const { f, pool } of stockPools)
    routes.push({ id: `v2-stock-v3-${f}`, label: `Pair → stock → USDG (V3 ${f / 10_000}%)`, legs: [{ venue: "uniswap-v2", pool: pair, tokenIn: traded, tokenOut: stock, feePips: 3000 }, { venue: "uniswap-v3", pool: pool!, tokenIn: stock, tokenOut: USDG, feePips: f }] });
  const stockUsdgV2 = await v2GetPair(stock, USDG, block, ch);
  if (stockUsdgV2) routes.push({ id: "v2-stock-v2", label: "Pair → stock → USDG (V2)", legs: [{ venue: "uniswap-v2", pool: pair, tokenIn: traded, tokenOut: stock, feePips: 3000 }, { venue: "uniswap-v2", pool: stockUsdgV2, tokenIn: stock, tokenOut: USDG, feePips: 3000 }] });
  const tradedWeth = traded.toLowerCase() === WETH.toLowerCase() ? null : await v2GetPair(traded, WETH, block, ch);
  if (tradedWeth) {
    const wethPools = (await Promise.all(fees.map(async (f) => ({ f, pool: await v3GetPool(WETH, USDG, f, block, ch) })))).filter((x) => x.pool);
    for (const { f, pool } of wethPools)
      routes.push({ id: `v2-weth-v3-${f}`, label: `Token → WETH (V2) → USDG (V3 ${f / 10_000}%)`, legs: [{ venue: "uniswap-v2", pool: tradedWeth, tokenIn: traded, tokenOut: WETH, feePips: 3000 }, { venue: "uniswap-v3", pool: pool!, tokenIn: WETH, tokenOut: USDG, feePips: f }] });
  }
  return routes;
}

const V3_FEES = [100, 500, 3000, 10000];

/** Every official pool between two assets: V3 fee tiers, the V2 pair, and the deepest V4 pools. */
async function legsBetween(x: Address, y: Address, block: bigint, ch: ChainProfile): Promise<RouteLegSpec[]> {
  const legs: RouteLegSpec[] = [];
  const native = x === NATIVE || y === NATIVE;
  const [v3, v2, v4] = await Promise.all([
    native ? Promise.resolve([] as (Address | null)[]) : Promise.all(V3_FEES.map((f) => v3GetPool(x, y, f, block, ch))),
    native ? Promise.resolve(null) : v2GetPair(x, y, block, ch),
    ch.uniswap.v4 ? liquidV4Pools(x, y, block, ch) : Promise.resolve([]),
  ]);
  v3.forEach((pool, i) => { if (pool) legs.push({ venue: "uniswap-v3", pool, tokenIn: x, tokenOut: y, feePips: V3_FEES[i] }); });
  if (v2) legs.push({ venue: "uniswap-v2", pool: v2, tokenIn: x, tokenOut: y, feePips: 3000 });
  if (ch.uniswap.v4)
    for (const p of v4)
      legs.push({ venue: "uniswap-v4", pool: ch.uniswap.v4.poolManager, tokenIn: x, tokenOut: y, feePips: p.lpFee, v4: { id: p.id, keyFee: p.fee, dynamicFee: p.dynamicFee, tickSpacing: p.tickSpacing, hooks: p.hooks, currency0: p.currency0, currency1: p.currency1 } });
  return legs;
}

const legTag = (l: RouteLegSpec) =>
  l.venue === "uniswap-v2" ? "V2" : `${l.venue === "uniswap-v3" ? "V3" : "V4"} ${l.v4?.dynamicFee ? "dynamic fee" : `${l.feePips / 10_000}%`}${l.v4 && l.v4.hooks !== NATIVE ? `, hook ${l.v4.hooks.slice(0, 6)}…${l.v4.hooks.slice(-4)}` : ""}`;
const legId = (l: RouteLegSpec) => (l.venue === "uniswap-v2" ? "v2" : l.venue === "uniswap-v3" ? `v3-${l.feePips}` : `v4-${l.v4!.id.slice(2, 10)}`);

/**
 * Generic exit routes for any token into the chain's quote asset (no Stock Token leg):
 * direct pools, then one hop through the wrapped native token (or native, on V4).
 * Every pool comes from the chain's official Uniswap factories / PoolManager.
 */
const routeCache = new Map<string, { at: number; routes: RouteSpec[] }>();
const ROUTE_TTL_MS = 5 * 60_000;

/**
 * Generic exit routes, cached per chain + token for 5 minutes: which pools exist changes rarely,
 * and every quote is still taken fresh at the caller's block (a pool created after the cached
 * lookup is picked up on the next refresh).
 */
export async function tokenExitRoutes(token: Address, block: bigint, ch: ChainProfile = DEFAULT_CHAIN, maxRoutes = 40): Promise<RouteSpec[]> {
  const k = `${ch.chainId}:${token.toLowerCase()}`;
  const hit = routeCache.get(k);
  if (hit && Date.now() - hit.at < ROUTE_TTL_MS) return hit.routes;
  const routes = await discoverExitRoutes(token, block, ch, maxRoutes);
  routeCache.set(k, { at: Date.now(), routes });
  if (routeCache.size > 2000) routeCache.delete(routeCache.keys().next().value as string);
  return routes;
}

async function discoverExitRoutes(token: Address, block: bigint, ch: ChainProfile, maxRoutes: number): Promise<RouteSpec[]> {
  const Q = ch.quote.address, W = ch.wrappedNative.address;
  const lc = token.toLowerCase();
  if (lc === Q.toLowerCase()) return [];
  const sym = (a: Address) => (a === NATIVE ? ch.native.symbol : a.toLowerCase() === W.toLowerCase() ? ch.wrappedNative.symbol : a.toLowerCase() === Q.toLowerCase() ? ch.quote.symbol : "Token");
  const routes: RouteSpec[] = [];
  const mids0 = [W, ...(ch.uniswap.v4 ? [NATIVE] : [])].filter((m) => m.toLowerCase() !== lc);
  // warm every pair lookup in parallel (results are reused below)
  const pairs = new Map<string, Promise<RouteLegSpec[]>>();
  const between = (a: Address, b: Address) => { const key = `${a}:${b}`; if (!pairs.has(key)) pairs.set(key, legsBetween(a, b, block, ch)); return pairs.get(key)!; };
  await Promise.all([between(token, Q), ...mids0.flatMap((m) => [between(token, m), between(m, Q)])]);
  for (const l of await between(token, Q)) routes.push({ id: legId(l), label: `${sym(token)} → ${ch.quote.symbol} (${legTag(l)})`, legs: [l] });
  const mids = [W, ...(ch.uniswap.v4 ? [NATIVE] : [])].filter((m) => m.toLowerCase() !== lc);
  for (const mid of mids) {
    const ins = await between(token, mid);
    if (!ins.length) continue;
    const outs = await between(mid, Q);
    for (const a of ins) for (const b of outs) routes.push({ id: `${legId(a)}-${sym(mid).toLowerCase()}-${legId(b)}`, label: `${sym(token)} → ${sym(mid)} (${legTag(a)}) → ${ch.quote.symbol} (${legTag(b)})`, legs: [a, b] });
  }
  return routes.slice(0, maxRoutes);
}

const v4Key = (l: RouteLegSpec): V4PoolKey => ({ currency0: l.v4!.currency0, currency1: l.v4!.currency1, fee: l.v4!.keyFee, tickSpacing: l.v4!.tickSpacing, hooks: l.v4!.hooks });

export async function quoteRoute(route: RouteSpec, amountIn: bigint, block: bigint, ch: ChainProfile = DEFAULT_CHAIN): Promise<RouteQuote> {
  const legs: LegQuote[] = [];
  let amt = amountIn;
  try {
    for (const leg of route.legs) {
      if (leg.venue === "uniswap-v2") {
        const { state } = await readV2Pair(leg.pool, block, ch);
        const inIs0 = state.token0.toLowerCase() === leg.tokenIn.toLowerCase();
        const [rIn, rOut] = inIs0 ? [state.reserve0, state.reserve1] : [state.reserve1, state.reserve0];
        const out = getAmountOutV2(amt, rIn, rOut);
        legs.push({ amountIn: amt, amountOut: out, feeIn: v2FeePaid(amt), spotOut: v2SpotOut(amt, rIn, rOut), gasEstimate: null });
        amt = out;
      } else if (leg.venue === "uniswap-v4") {
        const q = await quoteV4Single(v4Key(leg), leg.tokenIn, amt, block, ch);
        legs.push({ amountIn: amt, amountOut: q.amountOut, feeIn: (amt * BigInt(leg.feePips)) / 1_000_000n, spotOut: null, gasEstimate: q.gasEstimate });
        amt = q.amountOut;
      } else {
        const q = await quoteV3Single(leg.tokenIn, leg.tokenOut, leg.feePips, amt, block, ch);
        legs.push({ amountIn: amt, amountOut: q.amountOut, feeIn: (amt * BigInt(leg.feePips)) / 1_000_000n, spotOut: null, gasEstimate: q.gasEstimate });
        amt = q.amountOut;
      }
      if (amt === 0n) throw new Error("route returns zero output");
    }
    return { route, ok: true, legs, amountOut: amt };
  } catch (e) {
    return { route, ok: false, error: redact(e, 200), legs, amountOut: 0n };
  }
}

/** Find the storage slot of `balanceOf` for a token so a simulation can override it. */
const slotCache = new Map<string, { slot: Hex }>();
export async function findBalanceSlot(token: Address, holder: Address, block: bigint, ch: ChainProfile = DEFAULT_CHAIN): Promise<Hex | null> {
  const k = `${ch.chainId}:${token.toLowerCase()}`;
  const cached = slotCache.get(k);
  if (cached) return cached.slot;
  const c = chainClient(ch);
  const probe = 0x1234567890abcdefn;
  const candidates: Hex[] = [];
  // 1) Ask the node which storage keys balanceOf touches (exact, where eth_createAccessList is supported).
  try {
    const r = (await withBackoff(() =>
      c.request({ method: "eth_createAccessList" as never, params: [{ to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [holder] }) }, numberToHex(block)] as never }),
    )) as { accessList?: { address: Address; storageKeys: Hex[] }[] };
    const proxySlots = new Set(["0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc", "0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103", "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50"]);
    for (const e of r.accessList ?? []) if (e.address.toLowerCase() === token.toLowerCase()) for (const k of e.storageKeys) if (!proxySlots.has(k.toLowerCase())) candidates.push(k);
  } catch {
    /* not supported on this RPC: fall through to the layout scan */
  }
  // 2) Common layouts: plain and upgradeable (OpenZeppelin gaps put _balances around 51) mappings.
  const h = pad(holder, { size: 32 });
  for (let i = 0; i <= 60; i++) {
    const s = pad(numberToHex(i), { size: 32 });
    candidates.push(keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [holder, BigInt(i)]))); // solidity
    candidates.push(keccak256(`0x${s.slice(2)}${h.slice(2)}` as Hex)); // vyper
  }
  // OpenZeppelin ERC-7201 namespaced ERC20 storage (upgradeable tokens)
  const ozBase = 0x52c63247e1f47db19d5ce0460030c497f067ca4cebf71ba98eeadabe20bace00n;
  candidates.push(keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [holder, ozBase])));
  for (const slot of candidates) {
    try {
      const r = await withBackoff(() =>
        c.call({
          to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [holder] }), blockNumber: block,
          stateOverride: [{ address: token, stateDiff: [{ slot, value: pad(numberToHex(probe), { size: 32 }) }] }],
        }),
      );
      if (r.data && BigInt(r.data) === probe) {
        slotCache.set(k, { slot });
        return slot;
      }
    } catch {
      /* try next */
    }
  }
  return null;
}

export interface SimulationResult {
  status: "simulation-verified" | "simulation-mismatch" | "simulation-unavailable";
  reason?: string;
  outputs?: bigint[];
  gasUsed?: bigint;
  overrides?: { address: Address; kind: "code" | "storage"; slot?: Hex; note: string }[];
}

/** Execute the route's real pool swaps at `block` via eth_call with code + balance overrides. */
export async function simulateRoute(route: RouteSpec, amountIn: bigint, block: bigint, expected: RouteQuote, ch: ChainProfile = DEFAULT_CHAIN): Promise<SimulationResult> {
  const tokenIn = route.legs[0].tokenIn;
  if (route.legs.some((l) => l.venue === "uniswap-v4")) {
    if (!route.legs.every((l) => l.venue === "uniswap-v4"))
      return { status: "simulation-unavailable", reason: "Routes mixing Uniswap V4 with V2/V3 pools are quoted leg by leg but not executed as one transaction yet" };
    // All-V4: execute every leg together in one PoolManager unlock via the official V4Quoter.
    try {
      const r = await quoteV4Path(tokenIn, route.legs.map((l) => ({ tokenOut: l.tokenOut, fee: l.v4!.keyFee, tickSpacing: l.v4!.tickSpacing, hooks: l.v4!.hooks })), amountIn, block, ch);
      const ok = r.amountOut === expected.amountOut;
      return { status: ok ? "simulation-verified" : "simulation-mismatch", reason: ok ? undefined : `executed ${r.amountOut} vs quoted ${expected.amountOut}`, outputs: [r.amountOut], gasUsed: r.gasEstimate, overrides: [] };
    } catch (e) {
      return { status: "simulation-unavailable", reason: redact((e as Error).message.split("\n")[0], 200) };
    }
  }
  const slot = await findBalanceSlot(tokenIn, SIM_ADDRESS, block, ch);
  if (!slot) return { status: "simulation-unavailable", reason: "Could not locate the input token's balance storage slot for an override" };
  const legs = route.legs.map((l) => ({ kind: l.venue === "uniswap-v2" ? 2 : 3, pool: l.pool, tokenIn: l.tokenIn, tokenOut: l.tokenOut }));
  const overrides = [
    { address: SIM_ADDRESS, kind: "code" as const, note: "ExitSimulator runtime bytecode (never deployed)" },
    { address: tokenIn, kind: "storage" as const, slot, note: `balanceOf(${SIM_ADDRESS}) set to the entered size` },
  ];
  try {
    const r = await withBackoff(() =>
      chainClient(ch).call({
        to: SIM_ADDRESS, blockNumber: block, gas: 30_000_000n,
        data: encodeFunctionData({ abi: SIM_ABI, functionName: "simulate", args: [legs, amountIn] }),
        stateOverride: [
          { address: SIM_ADDRESS, code: SIM_CODE },
          { address: tokenIn, stateDiff: [{ slot, value: pad(numberToHex(amountIn), { size: 32 }) }] },
        ],
      }),
    );
    const [outputs, gasUsed] = decodeFunctionResult({ abi: SIM_ABI, functionName: "simulate", data: r.data! }) as [bigint[], bigint];
    const final = outputs[outputs.length - 1];
    return { status: final === expected.amountOut ? "simulation-verified" : "simulation-mismatch", reason: final === expected.amountOut ? undefined : `simulated ${final} vs quoted ${expected.amountOut}`, outputs: [...outputs], gasUsed, overrides };
  } catch (e) {
    return { status: "simulation-unavailable", reason: redact((e as Error).message.split("\n")[0], 200), overrides };
  }
}

export interface GasEstimate {
  l2GasUnits: bigint;
  l1GasUnits: bigint | null;
  gasPriceWei: bigint;
  costWei: bigint;
  ethUsd: { answer: bigint; decimals: number; updatedAt: number } | null;
  costUsdWad: bigint | null;
  method: string;
}

/**
 * Gas for executing the swap via SwapRouter02-style calldata: measured swap gas
 * from the simulation + 21k intrinsic + 30k router overhead (assumption,
 * stated), plus the Arbitrum L1 data component from NodeInterface.
 */
/** USD price of the chain's native gas token: a Chainlink feed, or the wrapped-native/quote V3 pool (quote assumed $1). */
async function nativeUsd(block: bigint, ch: ChainProfile): Promise<{ answer: bigint; decimals: number; updatedAt: number } | null> {
  if (ch.nativeUsd.kind === "chainlink") {
    const r = await readFeedLatest(ch.nativeUsd.feed, block, ch).catch(() => null);
    return r ? { answer: r.round.answer, decimals: r.decimals, updatedAt: r.round.updatedAt } : null;
  }
  // Best official route for one wrapped native token into the quote asset (quote asset taken at $1).
  const one = 10n ** BigInt(ch.wrappedNative.decimals);
  const cached = nativeUsdCache.get(ch.chainId);
  if (cached && Date.now() - cached.at < 60_000) return cached.v;
  const routes = await tokenExitRoutes(ch.wrappedNative.address, block, ch).catch(() => [] as RouteSpec[]);
  let q: { amountOut: bigint } | null = null;
  for (const rq of await Promise.all(routes.map((r) => quoteRoute(r, one, block, ch))))
    if (rq.ok && (!q || rq.amountOut > q.amountOut)) q = rq;
  if (!q) return null;
  const blk = await withBackoff(() => chainClient(ch).getBlock({ blockNumber: block })).catch(() => null);
  const v = { answer: q.amountOut, decimals: ch.quote.decimals, updatedAt: blk ? Number(blk.timestamp) : 0 };
  nativeUsdCache.set(ch.chainId, { at: Date.now(), v });
  return v;
}
const nativeUsdCache = new Map<number, { at: number; v: { answer: bigint; decimals: number; updatedAt: number } }>();

export async function estimateGas(swapGas: bigint | null, sampleCalldata: Hex, block: bigint, ch: ChainProfile = DEFAULT_CHAIN): Promise<GasEstimate | null> {
  if (swapGas === null) return null;
  const c = chainClient(ch);
  try {
    const [gasPrice, l1, eth] = await Promise.all([
      withBackoff(() => c.getGasPrice()),
      ch.arbitrumNodeInterface
        ? withBackoff(() => c.simulateContract({ address: "0x00000000000000000000000000000000000000C8", abi: nodeInterfaceAbi, functionName: "gasEstimateL1Component", args: [ch.uniswap.swapRouter02, false, sampleCalldata] }))
            .then((r) => r.result[0] as bigint)
            .catch(() => null)
        : Promise.resolve(null),
      nativeUsd(block, ch),
    ]);
    const l2 = swapGas + 21_000n + 30_000n;
    const units = l2 + (l1 ?? 0n);
    const costWei = units * gasPrice;
    const ethUsd = eth;
    const costUsdWad = ethUsd ? (costWei * ethUsd.answer) / 10n ** BigInt(ethUsd.decimals) : null;
    const priced = ch.nativeUsd.kind === "chainlink" ? "Chainlink feed" : `the best ${ch.wrappedNative.symbol} → ${ch.quote.symbol} route quote`;
    return { l2GasUnits: l2, l1GasUnits: l1, gasPriceWei: gasPrice, costWei, ethUsd, costUsdWad, method: `simulated swap gas + 21,000 intrinsic + 30,000 router overhead (assumed) + NodeInterface parent-chain component; ${ch.native.symbol} priced via ${priced}` };
  } catch {
    return null;
  }
}

export function routeEvidence(q: RouteQuote, block: number, amountIn: bigint, ch: ChainProfile = DEFAULT_CHAIN): Evidence {
  return makeEvidence({
    kind: "quote", chainId: ch.chainId, block, method: q.route.legs.map((l) => (l.venue === "uniswap-v2" ? "getReserves+getAmountOut" : l.venue === "uniswap-v4" ? "V4Quoter.quoteExactInputSingle" : "QuoterV2.quoteExactInputSingle")).join(" → "),
    address: q.route.legs[0].pool, source: RPC_LABEL(ch),
    summary: q.ok ? `${q.route.label}: quote ${q.amountOut} base units out for ${amountIn} in` : `${q.route.label}: no quote (${q.error})`,
    data: { route: q.route.id, ok: q.ok, amountIn: amountIn.toString(), amountOut: q.amountOut.toString(), legs: q.route.legs.map((l) => `${l.venue}:${l.v4 ? l.v4.id : l.pool}:${l.feePips}`).join("|"), error: q.error ?? null },
  });
}

export async function tokenBalanceAt(token: Address, holder: Address, block: bigint, ch: ChainProfile = DEFAULT_CHAIN) {
  return withBackoff(() => chainClient(ch).readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [holder], blockNumber: block }));
}
