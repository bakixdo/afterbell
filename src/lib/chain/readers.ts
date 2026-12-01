import { getAddress, isAddress, zeroAddress, type Address } from "viem";
import { chainClient, withBackoff } from "./rpc";
import { aggregatorAbi, erc20Abi, quoterV2Abi, stockTokenAbi, tickLensAbi, v2FactoryAbi, v2PairAbi, v3FactoryAbi, v3PoolAbi } from "./abis";
import { DEFAULT_CHAIN, chainRpcUrl, type ChainProfile } from "@/lib/config/chains";
import { makeEvidence, type Evidence } from "@/lib/report/evidence";

export const RPC_LABEL = (ch: ChainProfile = DEFAULT_CHAIN) => {
  const u = chainRpcUrl(ch);
  // never leak API keys embedded in provider URLs
  try {
    const url = new URL(u);
    return `${url.protocol}//${url.host}`;
  } catch {
    return "rpc";
  }
};

export interface TokenInfo {
  address: Address;
  name: string;
  symbol: string;
  decimals: number;
  totalSupply: bigint;
  hasCode: boolean;
}

/**
 * Token metadata is untrusted: names/symbols are attacker-controlled strings.
 * We clamp length and strip control characters before they reach the UI or an agent prompt.
 */
export function sanitizeLabel(s: string, max = 48): string {
  return s.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, "").slice(0, max).trim() || "?";
}

export async function readToken(address: Address, block: bigint, ch: ChainProfile = DEFAULT_CHAIN): Promise<{ token: TokenInfo; evidence: Evidence }> {
  const c = chainClient(ch);
  const [code, name, symbol, decimals, totalSupply] = await withBackoff(() =>
    Promise.all([
      c.getCode({ address, blockNumber: block }),
      c.readContract({ address, abi: erc20Abi, functionName: "name", blockNumber: block }).catch(() => "?"),
      c.readContract({ address, abi: erc20Abi, functionName: "symbol", blockNumber: block }).catch(() => "?"),
      c.readContract({ address, abi: erc20Abi, functionName: "decimals", blockNumber: block }),
      c.readContract({ address, abi: erc20Abi, functionName: "totalSupply", blockNumber: block }),
    ]),
  );
  const token: TokenInfo = { address: getAddress(address), name: sanitizeLabel(name as string), symbol: sanitizeLabel(symbol as string, 16), decimals: Number(decimals), totalSupply: totalSupply as bigint, hasCode: !!code && code !== "0x" };
  const evidence = makeEvidence({
    kind: "contract_read", chainId: ch.chainId, block: Number(block), address: token.address, method: "name/symbol/decimals/totalSupply",
    source: RPC_LABEL(ch), summary: `${token.symbol} has ${token.decimals} decimals (ERC-20 read at block ${block})`,
    data: { name: token.name, symbol: token.symbol, decimals: token.decimals, totalSupply: token.totalSupply.toString(), hasCode: token.hasCode },
  });
  return { token, evidence };
}

export interface V2PairState {
  pair: Address;
  token0: Address;
  token1: Address;
  factory: Address;
  reserve0: bigint;
  reserve1: bigint;
  blockTimestampLast: number;
  factoryConfirms: boolean;
}

export async function readV2Pair(pair: Address, block: bigint, ch: ChainProfile = DEFAULT_CHAIN): Promise<{ state: V2PairState; evidence: Evidence[] }> {
  const c = chainClient(ch);
  const [token0, token1, factory, reserves] = await withBackoff(() =>
    Promise.all([
      c.readContract({ address: pair, abi: v2PairAbi, functionName: "token0", blockNumber: block }),
      c.readContract({ address: pair, abi: v2PairAbi, functionName: "token1", blockNumber: block }),
      c.readContract({ address: pair, abi: v2PairAbi, functionName: "factory", blockNumber: block }),
      c.readContract({ address: pair, abi: v2PairAbi, functionName: "getReserves", blockNumber: block }),
    ]),
  );
  const registered = await withBackoff(() => c.readContract({ address: ch.uniswap.v2Factory, abi: v2FactoryAbi, functionName: "getPair", args: [token0, token1], blockNumber: block }));
  const state: V2PairState = {
    pair: getAddress(pair), token0, token1, factory,
    reserve0: reserves[0], reserve1: reserves[1], blockTimestampLast: reserves[2],
    factoryConfirms: getAddress(registered) === getAddress(pair) && getAddress(factory) === getAddress(ch.uniswap.v2Factory),
  };
  const evidence = [
    makeEvidence({
      kind: "contract_read", chainId: ch.chainId, block: Number(block), address: state.pair, method: "token0/token1/factory/getReserves",
      source: RPC_LABEL(ch), summary: `Uniswap V2 pair reserves at block ${block}`,
      data: { token0, token1, factory, reserve0: state.reserve0.toString(), reserve1: state.reserve1.toString(), blockTimestampLast: state.blockTimestampLast },
    }),
    makeEvidence({
      kind: "contract_read", chainId: ch.chainId, block: Number(block), address: ch.uniswap.v2Factory, method: "getPair(token0,token1)",
      source: RPC_LABEL(ch), summary: state.factoryConfirms ? "Official Uniswap V2 factory returns this pair for its tokens" : "Factory does NOT confirm this pair",
      data: { returned: registered, expected: state.pair, confirms: state.factoryConfirms },
    }),
  ];
  return { state, evidence };
}

export async function v2GetPair(a: Address, b: Address, block: bigint, ch: ChainProfile = DEFAULT_CHAIN): Promise<Address | null> {
  const r = await withBackoff(() => chainClient(ch).readContract({ address: ch.uniswap.v2Factory, abi: v2FactoryAbi, functionName: "getPair", args: [a, b], blockNumber: block }));
  return r === zeroAddress ? null : r;
}

export interface V3PoolInfo {
  pool: Address;
  token0: Address;
  token1: Address;
  fee: number;
  tickSpacing: number;
  sqrtPriceX96: bigint;
  tick: number;
  liquidity: bigint;
  factoryConfirms: boolean;
}

export async function v3GetPool(a: Address, b: Address, fee: number, block: bigint, ch: ChainProfile = DEFAULT_CHAIN): Promise<Address | null> {
  const r = await withBackoff(() => chainClient(ch).readContract({ address: ch.uniswap.v3Factory, abi: v3FactoryAbi, functionName: "getPool", args: [a, b, fee], blockNumber: block }));
  return r === zeroAddress ? null : r;
}

export async function readV3Pool(pool: Address, block: bigint, ch: ChainProfile = DEFAULT_CHAIN): Promise<{ info: V3PoolInfo; evidence: Evidence }> {
  const c = chainClient(ch);
  const [token0, token1, fee, tickSpacing, slot0, liquidity, factory] = await withBackoff(() =>
    Promise.all([
      c.readContract({ address: pool, abi: v3PoolAbi, functionName: "token0", blockNumber: block }),
      c.readContract({ address: pool, abi: v3PoolAbi, functionName: "token1", blockNumber: block }),
      c.readContract({ address: pool, abi: v3PoolAbi, functionName: "fee", blockNumber: block }),
      c.readContract({ address: pool, abi: v3PoolAbi, functionName: "tickSpacing", blockNumber: block }),
      c.readContract({ address: pool, abi: v3PoolAbi, functionName: "slot0", blockNumber: block }),
      c.readContract({ address: pool, abi: v3PoolAbi, functionName: "liquidity", blockNumber: block }),
      c.readContract({ address: pool, abi: v3PoolAbi, functionName: "factory", blockNumber: block }),
    ]),
  );
  const registered = await v3GetPool(token0, token1, Number(fee), block, ch);
  const info: V3PoolInfo = {
    pool: getAddress(pool), token0, token1, fee: Number(fee), tickSpacing: Number(tickSpacing),
    sqrtPriceX96: slot0[0], tick: Number(slot0[1]), liquidity,
    factoryConfirms: !!registered && getAddress(registered) === getAddress(pool) && getAddress(factory) === getAddress(ch.uniswap.v3Factory),
  };
  const evidence = makeEvidence({
    kind: "contract_read", chainId: ch.chainId, block: Number(block), address: info.pool, method: "slot0/liquidity/fee/tickSpacing + factory.getPool",
    source: RPC_LABEL(ch), summary: `Uniswap V3 pool state at block ${block} (fee ${info.fee / 10_000}%)`,
    data: { token0, token1, fee: info.fee, tickSpacing: info.tickSpacing, sqrtPriceX96: info.sqrtPriceX96.toString(), tick: info.tick, liquidity: info.liquidity.toString(), factoryConfirms: info.factoryConfirms },
  });
  return { info, evidence };
}

/** Read initialized ticks for ±`words` bitmap words around `tick` via TickLens (one block). */
export async function readTickMap(pool: Address, tick: number, tickSpacing: number, words: number, block: bigint, ch: ChainProfile = DEFAULT_CHAIN): Promise<{ ticks: Map<number, bigint>; gross: Map<number, bigint>; coveredRange: [number, number] }> {
  const c = chainClient(ch);
  const compressed = Math.floor(tick / tickSpacing);
  const center = compressed >> 8;
  const idx: number[] = [];
  for (let w = center - words; w <= center + words; w++) idx.push(w);
  const res = await withBackoff(() =>
    c.multicall({
      contracts: idx.map((w) => ({ address: ch.uniswap.v3TickLens, abi: tickLensAbi, functionName: "getPopulatedTicksInWord" as const, args: [pool, w] as const })),
      blockNumber: block,
      allowFailure: false,
    }),
  );
  const ticks = new Map<number, bigint>();
  const gross = new Map<number, bigint>();
  for (const word of res as readonly (readonly { tick: number; liquidityNet: bigint; liquidityGross: bigint }[])[])
    for (const t of word) {
      ticks.set(Number(t.tick), t.liquidityNet);
      gross.set(Number(t.tick), t.liquidityGross);
    }
  const lo = (center - words) * 256 * tickSpacing;
  const hi = ((center + words) * 256 + 255) * tickSpacing;
  return { ticks, gross, coveredRange: [lo, hi] };
}

export async function quoteV3Single(tokenIn: Address, tokenOut: Address, fee: number, amountIn: bigint, block: bigint, ch: ChainProfile = DEFAULT_CHAIN) {
  const r = await withBackoff(() =>
    chainClient(ch).simulateContract({
      address: ch.uniswap.v3QuoterV2, abi: quoterV2Abi, functionName: "quoteExactInputSingle",
      args: [{ tokenIn, tokenOut, amountIn, fee, sqrtPriceLimitX96: 0n }], blockNumber: block,
    }),
  );
  const [amountOut, sqrtPriceX96After, ticksCrossed, gasEstimate] = r.result;
  return { amountOut, sqrtPriceX96After, ticksCrossed: Number(ticksCrossed), gasEstimate };
}

export interface FeedRound {
  roundId: bigint;
  answer: bigint;
  startedAt: number;
  updatedAt: number;
}

export async function readFeedLatest(proxy: Address, block: bigint, ch: ChainProfile = DEFAULT_CHAIN): Promise<{ round: FeedRound; decimals: number; description: string }> {
  const c = chainClient(ch);
  const [r, decimals, description] = await withBackoff(() =>
    Promise.all([
      c.readContract({ address: proxy, abi: aggregatorAbi, functionName: "latestRoundData", blockNumber: block }),
      c.readContract({ address: proxy, abi: aggregatorAbi, functionName: "decimals", blockNumber: block }),
      c.readContract({ address: proxy, abi: aggregatorAbi, functionName: "description", blockNumber: block }).catch(() => ""),
    ]),
  );
  return { round: { roundId: r[0], answer: r[1], startedAt: Number(r[2]), updatedAt: Number(r[3]) }, decimals: Number(decimals), description: sanitizeLabel(description as string, 64) };
}

/** Walk feed rounds backwards (same phase) until updatedAt < fromTs. Rounds are stored on-chain, so no archive is needed. */
export async function readFeedRoundsSince(proxy: Address, fromTs: number, block: bigint, maxRounds = 3000): Promise<FeedRound[]> {
  const c = chainClient();
  const latest = await readFeedLatest(proxy, block);
  const phase = latest.round.roundId >> 64n;
  let agg = latest.round.roundId & ((1n << 64n) - 1n);
  const out: FeedRound[] = [latest.round];
  const BATCH = 40n;
  while (agg > 1n && out.length < maxRounds) {
    const ids: bigint[] = [];
    for (let i = 1n; i <= BATCH && agg - i >= 1n; i++) ids.push((phase << 64n) | (agg - i));
    const res = await withBackoff(() =>
      c.multicall({ contracts: ids.map((id) => ({ address: proxy, abi: aggregatorAbi, functionName: "getRoundData" as const, args: [id] as const })), blockNumber: block, allowFailure: true }),
    );
    let stop = false;
    for (const r of res) {
      if (r.status !== "success") continue;
      const [roundId, answer, startedAt, updatedAt] = r.result as readonly [bigint, bigint, bigint, bigint, bigint];
      out.push({ roundId, answer, startedAt: Number(startedAt), updatedAt: Number(updatedAt) });
      if (Number(updatedAt) < fromTs) stop = true;
    }
    agg -= BATCH;
    if (stop) break;
  }
  return out.sort((a, b) => a.updatedAt - b.updatedAt);
}

export async function readStockExtras(token: Address, block: bigint) {
  const c = chainClient();
  const [ui, paused] = await Promise.all([
    c.readContract({ address: token, abi: stockTokenAbi, functionName: "uiMultiplier", blockNumber: block }).catch(() => null),
    c.readContract({ address: token, abi: stockTokenAbi, functionName: "oraclePaused", blockNumber: block }).catch(() => null),
  ]);
  return { uiMultiplier: ui as bigint | null, oraclePaused: paused as boolean | null };
}

export function assertAddress(s: string): Address {
  const t = s.trim();
  if (!isAddress(t, { strict: false })) throw new Error("Not a valid 0x address");
  return getAddress(t.toLowerCase());
}
