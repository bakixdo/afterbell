/**
 * Live exit estimation into USDG: route enumeration, deterministic quotes,
 * fixed-block simulation (eth_call + state overrides) and itemized gas.
 */
import { decodeFunctionResult, encodeAbiParameters, encodeFunctionData, keccak256, numberToHex, pad, type Address, type Hex } from "viem";
import artifacts from "@/lib/contracts/artifacts.json";
import { mainnetClient, withBackoff } from "@/lib/chain/rpc";
import { erc20Abi, nodeInterfaceAbi } from "@/lib/chain/abis";
import { quoteV3Single, readFeedLatest, readV2Pair, v2GetPair, v3GetPool, RPC_LABEL } from "@/lib/chain/readers";
import { MAINNET, ANALYSIS_NETWORK } from "@/lib/config/networks";
import { getAmountOutV2, v2FeePaid, v2SpotOut } from "./v2math";
import { makeEvidence, type Evidence } from "@/lib/report/evidence";
import { redact } from "@/lib/redact";

export const SIM_ADDRESS = "0x00000000000000000000000000000000afbe11ab" as Address;
const SIM_ABI = artifacts.ExitSimulator.abi as typeof artifacts.ExitSimulator.abi;
const SIM_CODE = artifacts.ExitSimulator.deployedBytecode as Hex;

export interface RouteLegSpec {
  venue: "uniswap-v2" | "uniswap-v3";
  pool: Address;
  tokenIn: Address;
  tokenOut: Address;
  feePips: number;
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

const CHAIN = ANALYSIS_NETWORK.chainId;

/** Enumerate supported routes from `traded` to USDG (narrow, explicit set). */
export async function candidateRoutes(traded: Address, stock: Address, pair: Address, block: bigint): Promise<RouteSpec[]> {
  const USDG = MAINNET.USDG.address, WETH = MAINNET.WETH.address;
  const routes: RouteSpec[] = [];
  const fees = [100, 500, 3000, 10000];
  const stockPools = (await Promise.all(fees.map(async (f) => ({ f, pool: await v3GetPool(stock, USDG, f, block) })))).filter((x) => x.pool);
  for (const { f, pool } of stockPools)
    routes.push({ id: `v2-stock-v3-${f}`, label: `Pair → stock → USDG (V3 ${f / 10_000}%)`, legs: [{ venue: "uniswap-v2", pool: pair, tokenIn: traded, tokenOut: stock, feePips: 3000 }, { venue: "uniswap-v3", pool: pool!, tokenIn: stock, tokenOut: USDG, feePips: f }] });
  const stockUsdgV2 = await v2GetPair(stock, USDG, block);
  if (stockUsdgV2) routes.push({ id: "v2-stock-v2", label: "Pair → stock → USDG (V2)", legs: [{ venue: "uniswap-v2", pool: pair, tokenIn: traded, tokenOut: stock, feePips: 3000 }, { venue: "uniswap-v2", pool: stockUsdgV2, tokenIn: stock, tokenOut: USDG, feePips: 3000 }] });
  const tradedWeth = traded.toLowerCase() === WETH.toLowerCase() ? null : await v2GetPair(traded, WETH, block);
  if (tradedWeth) {
    const wethPools = (await Promise.all(fees.map(async (f) => ({ f, pool: await v3GetPool(WETH, USDG, f, block) })))).filter((x) => x.pool);
    for (const { f, pool } of wethPools)
      routes.push({ id: `v2-weth-v3-${f}`, label: `Token → WETH (V2) → USDG (V3 ${f / 10_000}%)`, legs: [{ venue: "uniswap-v2", pool: tradedWeth, tokenIn: traded, tokenOut: WETH, feePips: 3000 }, { venue: "uniswap-v3", pool: pool!, tokenIn: WETH, tokenOut: USDG, feePips: f }] });
  }
  return routes;
}

export async function quoteRoute(route: RouteSpec, amountIn: bigint, block: bigint): Promise<RouteQuote> {
  const legs: LegQuote[] = [];
  let amt = amountIn;
  try {
    for (const leg of route.legs) {
      if (leg.venue === "uniswap-v2") {
        const { state } = await readV2Pair(leg.pool, block);
        const inIs0 = state.token0.toLowerCase() === leg.tokenIn.toLowerCase();
        const [rIn, rOut] = inIs0 ? [state.reserve0, state.reserve1] : [state.reserve1, state.reserve0];
        const out = getAmountOutV2(amt, rIn, rOut);
        legs.push({ amountIn: amt, amountOut: out, feeIn: v2FeePaid(amt), spotOut: v2SpotOut(amt, rIn, rOut), gasEstimate: null });
        amt = out;
      } else {
        const q = await quoteV3Single(leg.tokenIn, leg.tokenOut, leg.feePips, amt, block);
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
export async function findBalanceSlot(token: Address, holder: Address, block: bigint): Promise<Hex | null> {
  const k = token.toLowerCase();
  const cached = slotCache.get(k);
  if (cached) return cached.slot;
  const c = mainnetClient();
  const probe = 0x1234567890abcdefn;
  const candidates: Hex[] = [];
  const h = pad(holder, { size: 32 });
  for (let i = 0; i <= 30; i++) {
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
export async function simulateRoute(route: RouteSpec, amountIn: bigint, block: bigint, expected: RouteQuote): Promise<SimulationResult> {
  const tokenIn = route.legs[0].tokenIn;
  const slot = await findBalanceSlot(tokenIn, SIM_ADDRESS, block);
  if (!slot) return { status: "simulation-unavailable", reason: "Could not locate the input token's balance storage slot for an override" };
  const legs = route.legs.map((l) => ({ kind: l.venue === "uniswap-v2" ? 2 : 3, pool: l.pool, tokenIn: l.tokenIn, tokenOut: l.tokenOut }));
  const overrides = [
    { address: SIM_ADDRESS, kind: "code" as const, note: "ExitSimulator runtime bytecode (never deployed)" },
    { address: tokenIn, kind: "storage" as const, slot, note: `balanceOf(${SIM_ADDRESS}) set to the entered size` },
  ];
  try {
    const r = await withBackoff(() =>
      mainnetClient().call({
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
export async function estimateGas(swapGas: bigint | null, sampleCalldata: Hex, block: bigint): Promise<GasEstimate | null> {
  if (swapGas === null) return null;
  const c = mainnetClient();
  try {
    const [gasPrice, l1, eth] = await Promise.all([
      withBackoff(() => c.getGasPrice()),
      withBackoff(() => c.simulateContract({ address: "0x00000000000000000000000000000000000000C8", abi: nodeInterfaceAbi, functionName: "gasEstimateL1Component", args: [MAINNET.uniswap.swapRouter02, false, sampleCalldata] }))
        .then((r) => r.result[0] as bigint)
        .catch(() => null),
      readFeedLatest(MAINNET.chainlink.ethUsd, block).catch(() => null),
    ]);
    const l2 = swapGas + 21_000n + 30_000n;
    const units = l2 + (l1 ?? 0n);
    const costWei = units * gasPrice;
    const ethUsd = eth ? { answer: eth.round.answer, decimals: eth.decimals, updatedAt: eth.round.updatedAt } : null;
    const costUsdWad = ethUsd ? (costWei * ethUsd.answer) / 10n ** BigInt(ethUsd.decimals) : null;
    return { l2GasUnits: l2, l1GasUnits: l1, gasPriceWei: gasPrice, costWei, ethUsd, costUsdWad, method: "simulated swap gas + 21,000 intrinsic + 30,000 router overhead (assumed) + NodeInterface L1 component" };
  } catch {
    return null;
  }
}

export function routeEvidence(q: RouteQuote, block: number, amountIn: bigint): Evidence {
  return makeEvidence({
    kind: "quote", chainId: CHAIN, block, method: q.route.legs.map((l) => (l.venue === "uniswap-v2" ? "getReserves+getAmountOut" : "QuoterV2.quoteExactInputSingle")).join(" → "),
    address: q.route.legs[0].pool, source: RPC_LABEL(),
    summary: q.ok ? `${q.route.label}: quote ${q.amountOut} base units out for ${amountIn} in` : `${q.route.label}: no quote (${q.error})`,
    data: { route: q.route.id, ok: q.ok, amountIn: amountIn.toString(), amountOut: q.amountOut.toString(), legs: q.route.legs.map((l) => `${l.venue}:${l.pool}:${l.feePips}`).join("|"), error: q.error ?? null },
  });
}

export async function tokenBalanceAt(token: Address, holder: Address, block: bigint) {
  return withBackoff(() => mainnetClient().readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [holder], blockNumber: block }));
}
