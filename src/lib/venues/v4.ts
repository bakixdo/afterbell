/**
 * Uniswap V4 reads: pool discovery from PoolManager Initialize logs (filtered by both currencies,
 * so each query is narrow), pool state from StateView, and quotes from the official V4Quoter.
 *
 * The V4Quoter runs the swap inside the real PoolManager (unlock -> swap -> revert with the result),
 * including any hook the pool uses, so its output is an execution at that block, not an estimate.
 * Native currency is address(0).
 */
import { decodeEventLog, encodeAbiParameters, keccak256, pad, parseAbi, parseAbiItem, toEventSelector, zeroAddress, type Address, type Hex } from "viem";
import { chainClient, getLogsChunked, withBackoff } from "@/lib/chain/rpc";
import type { ChainProfile } from "@/lib/config/chains";

export interface V4PoolKey {
  currency0: Address;
  currency1: Address;
  fee: number;
  tickSpacing: number;
  hooks: Address;
}
export interface V4Pool extends V4PoolKey {
  id: Hex;
  /** Current LP fee in pips from slot0 (differs from `fee` when the pool uses a dynamic fee). */
  lpFee: number;
  dynamicFee: boolean;
  liquidity: bigint;
  sqrtPriceX96: bigint;
  tick: number;
  initializedAt: number;
}

const initEvent = parseAbiItem("event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)");
const INIT_TOPIC = toEventSelector(initEvent);
const stateViewAbi = parseAbi([
  "function getLiquidity(bytes32 poolId) view returns (uint128)",
  "function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)",
]);
const poolKeyType = { type: "tuple", components: [{ name: "currency0", type: "address" }, { name: "currency1", type: "address" }, { name: "fee", type: "uint24" }, { name: "tickSpacing", type: "int24" }, { name: "hooks", type: "address" }] } as const;
export const v4QuoterAbi = [
  {
    type: "function", name: "quoteExactInputSingle", stateMutability: "nonpayable",
    inputs: [{ name: "params", type: "tuple", components: [{ name: "poolKey", ...poolKeyType }, { name: "zeroForOne", type: "bool" }, { name: "exactAmount", type: "uint128" }, { name: "hookData", type: "bytes" }] }],
    outputs: [{ name: "amountOut", type: "uint256" }, { name: "gasEstimate", type: "uint256" }],
  },
  {
    type: "function", name: "quoteExactInput", stateMutability: "nonpayable",
    inputs: [{ name: "params", type: "tuple", components: [
      { name: "exactCurrency", type: "address" },
      { name: "path", type: "tuple[]", components: [{ name: "intermediateCurrency", type: "address" }, { name: "fee", type: "uint24" }, { name: "tickSpacing", type: "int24" }, { name: "hooks", type: "address" }, { name: "hookData", type: "bytes" }] },
      { name: "exactAmount", type: "uint128" },
    ] }],
    outputs: [{ name: "amountOut", type: "uint256" }, { name: "gasEstimate", type: "uint256" }],
  },
] as const;

export const sortCurrencies = (a: Address, b: Address): [Address, Address] => (BigInt(a) < BigInt(b) ? [a, b] : [b, a]);

export function v4PoolId(k: V4PoolKey): Hex {
  return keccak256(encodeAbiParameters([poolKeyType], [{ currency0: k.currency0, currency1: k.currency1, fee: k.fee, tickSpacing: k.tickSpacing, hooks: k.hooks }]));
}

/** Initialize logs are immutable: cache each pair's pool keys and only scan new blocks after that. */
const keyCache = new Map<string, { scannedTo: number; keys: (V4PoolKey & { id: Hex; initializedAt: number })[] }>();

/** Every V4 pool between two currencies, from PoolManager Initialize logs, with live state at `block`. */
export async function v4PoolsBetween(a: Address, b: Address, block: bigint, ch: ChainProfile): Promise<V4Pool[]> {
  const v4 = ch.uniswap.v4;
  if (!v4) return [];
  const [c0, c1] = sortCurrencies(a, b);
  const ck = `${ch.chainId}:${c0}:${c1}`.toLowerCase();
  const cached = keyCache.get(ck) ?? { scannedTo: -1, keys: [] };
  const to = Number(block);
  if (to > cached.scannedTo) {
    const logs = await getLogsChunked({ address: v4.poolManager, topics: [INIT_TOPIC, null, pad(c0, { size: 32 }), pad(c1, { size: 32 })] }, cached.scannedTo + 1, to, 9_999_999, ch);
    for (const l of logs) {
      const ev = decodeEventLog({ abi: [initEvent], data: l.data, topics: l.topics as [Hex, ...Hex[]] }).args;
      const key: V4PoolKey = { currency0: ev.currency0, currency1: ev.currency1, fee: Number(ev.fee), tickSpacing: Number(ev.tickSpacing), hooks: ev.hooks };
      if (v4PoolId(key) !== ev.id) continue; // the id must commit to the key we decoded
      cached.keys.push({ ...key, id: ev.id, initializedAt: l.blockNumber });
    }
    cached.scannedTo = to;
    keyCache.set(ck, cached);
  }
  const keys = cached.keys.filter((k) => k.initializedAt <= to);
  if (!keys.length) return [];
  const res = await withBackoff(() =>
    chainClient(ch).multicall({
      contracts: keys.flatMap((k) => [
        { address: v4.stateView, abi: stateViewAbi, functionName: "getLiquidity" as const, args: [k.id] as const },
        { address: v4.stateView, abi: stateViewAbi, functionName: "getSlot0" as const, args: [k.id] as const },
      ]),
      blockNumber: block,
      allowFailure: true,
    }),
  );
  return keys.map((k, i) => {
    const liq = res[2 * i], s0 = res[2 * i + 1];
    const slot0 = s0.status === "success" ? (s0.result as readonly [bigint, number, number, number]) : null;
    const dynamicFee = k.fee === DYNAMIC_FEE_FLAG;
    return { ...k, liquidity: liq.status === "success" ? (liq.result as bigint) : 0n, sqrtPriceX96: slot0?.[0] ?? 0n, tick: Number(slot0?.[1] ?? 0), lpFee: Number(slot0?.[3] ?? (dynamicFee ? 0 : k.fee)), dynamicFee };
  });
}

/** The deepest `max` V4 pools between two currencies (active liquidity > 0). */
export async function liquidV4Pools(a: Address, b: Address, block: bigint, ch: ChainProfile, max = 3): Promise<V4Pool[]> {
  const pools = (await v4PoolsBetween(a, b, block, ch)).filter((p) => p.liquidity > 0n && p.sqrtPriceX96 > 0n);
  return pools.sort((x, y) => (y.liquidity > x.liquidity ? 1 : y.liquidity < x.liquidity ? -1 : 0)).slice(0, max);
}

/** Turn V4Quoter reverts into plain reasons. The quoter wraps pool/hook reverts in UnexpectedRevertBytes. */
export function explainV4Error(e: unknown): Error {
  const seen = new Set<unknown>();
  let blob = "";
  for (let x: unknown = e; x && !seen.has(x); x = (x as { cause?: unknown }).cause) {
    seen.add(x);
    const o = x as { message?: string; data?: unknown; raw?: unknown };
    blob += ` ${o.message ?? ""} ${typeof o.data === "string" ? o.data : JSON.stringify(o.data ?? "")} ${typeof o.raw === "string" ? o.raw : ""}`;
  }
  const b = blob.toLowerCase();
  if (b.includes("7a5ed734")) return new Error("The pool cannot absorb this size: it runs out of liquidity before the full amount is sold");
  if (b.includes("486aa307")) return new Error("V4 pool is not initialized");
  if (b.includes("6190b2b0")) return new Error("The swap reverted inside the V4 pool or its hook at this size");
  return e instanceof Error ? e : new Error(String(e));
}

/** Quote one V4 pool (exact input) at `block`. Runs the real swap in the PoolManager and reverts. */
export async function quoteV4Single(key: V4PoolKey, tokenIn: Address, amountIn: bigint, block: bigint, ch: ChainProfile) {
  const v4 = ch.uniswap.v4;
  if (!v4) throw new Error(`Uniswap V4 is not configured on ${ch.name}`);
  const zeroForOne = tokenIn.toLowerCase() === key.currency0.toLowerCase();
  const r = await withBackoff(() =>
    chainClient(ch).simulateContract({
      address: v4.quoter, abi: v4QuoterAbi, functionName: "quoteExactInputSingle",
      args: [{ poolKey: key, zeroForOne, exactAmount: amountIn, hookData: "0x" }], blockNumber: block,
    }),
  ).catch((e) => { throw explainV4Error(e); });
  const [amountOut, gasEstimate] = r.result;
  return { amountOut, gasEstimate };
}

/** Quote a multi-hop V4 path in one PoolManager unlock (all legs execute together, then revert). */
export async function quoteV4Path(tokenIn: Address, legs: { tokenOut: Address; fee: number; tickSpacing: number; hooks: Address }[], amountIn: bigint, block: bigint, ch: ChainProfile) {
  const v4 = ch.uniswap.v4;
  if (!v4) throw new Error(`Uniswap V4 is not configured on ${ch.name}`);
  const r = await withBackoff(() =>
    chainClient(ch).simulateContract({
      address: v4.quoter, abi: v4QuoterAbi, functionName: "quoteExactInput",
      args: [{ exactCurrency: tokenIn, path: legs.map((l) => ({ intermediateCurrency: l.tokenOut, fee: l.fee, tickSpacing: l.tickSpacing, hooks: l.hooks, hookData: "0x" as Hex })), exactAmount: amountIn }], blockNumber: block,
    }),
  ).catch((e) => { throw explainV4Error(e); });
  const [amountOut, gasEstimate] = r.result;
  return { amountOut, gasEstimate };
}

export const NATIVE = zeroAddress;
/** PoolKey.fee value marking a hook-controlled dynamic fee (LPFeeLibrary.DYNAMIC_FEE_FLAG). */
export const DYNAMIC_FEE_FLAG = 0x800000;
