import { createPublicClient, http, type Address, type Hex, type PublicClient, type Log } from "viem";
import { ANALYSIS_NETWORK } from "@/lib/config/networks";
import { DEFAULT_CHAIN, chainRpcUrl, type ChainProfile } from "@/lib/config/chains";

/** Minimal chain definition for Robinhood Chain mainnet (viem doesn't need more for reads). */
export const robinhoodMainnet = {
  id: ANALYSIS_NETWORK.chainId,
  name: ANALYSIS_NETWORK.name,
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [ANALYSIS_NETWORK.publicRpc] } },
  blockExplorers: { default: { name: "Blockscout", url: ANALYSIS_NETWORK.explorer } },
  contracts: { multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" as Address } },
} as const;

const clients = new Map<number, PublicClient>();

/** Read-only client for an analysis chain profile (one per chain, shared). */
export function chainClient(ch: ChainProfile = DEFAULT_CHAIN): PublicClient {
  const hit = clients.get(ch.chainId);
  if (hit) return hit;
  const chain = {
    id: ch.chainId,
    name: ch.name,
    nativeCurrency: { name: ch.native.name, symbol: ch.native.symbol, decimals: 18 },
    rpcUrls: { default: { http: [ch.publicRpc] } },
    blockExplorers: { default: { name: "Explorer", url: ch.explorer } },
    contracts: { multicall3: { address: ch.multicall3 } },
  } as const;
  const c = createPublicClient({
    chain,
    transport: http(chainRpcUrl(ch), {
      retryCount: 5,
      retryDelay: 600,
      timeout: 45_000,
      batch: { batchSize: 20, wait: 8 },
    }),
  }) as PublicClient;
  clients.set(ch.chainId, c);
  return c;
}

/** Robinhood Chain mainnet client (the default analysis chain). */
export function mainnetClient(): PublicClient {
  return chainClient(DEFAULT_CHAIN);
}

/** Tiny concurrency limiter so we stay under the public endpoint's rate limits. */
export function limiter(concurrency: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return async function run<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= concurrency) await new Promise<void>((r) => queue.push(r));
    active++;
    try {
      return await fn();
    } finally {
      active--;
      queue.shift()?.();
    }
  };
}

const limit = limiter(Number(process.env.RPC_CONCURRENCY || 4));

async function withBackoff<T>(fn: () => Promise<T>, tries = 6): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await limit(fn);
    } catch (e) {
      lastErr = e;
      const msg = String((e as Error)?.message || e);
      const retryable = /\b(429|502|503)\b|Too Many|rate limit|timed? ?out|ECONNRESET|fetch failed/i.test(msg) && !/revert/i.test(msg);
      if (!retryable) throw e;
      await new Promise((r) => setTimeout(r, 700 * 2 ** i));
    }
  }
  throw lastErr;
}

export interface RawLog {
  address: Address;
  topics: Hex[];
  data: Hex;
  blockNumber: number;
  transactionHash: Hex;
  logIndex: number;
}

/**
 * eth_getLogs over an arbitrary range, splitting on the endpoint's limits
 * (10M blocks with an address filter, 10k results per call).
 */
export async function getLogsChunked(
  filter: { address: Address; topics: (Hex | null)[] },
  fromBlock: number,
  toBlock: number,
  step = 9_999_999,
  ch: ChainProfile = DEFAULT_CHAIN,
): Promise<RawLog[]> {
  const client = chainClient(ch);
  const out: RawLog[] = [];
  for (let s = fromBlock; s <= toBlock; s += step + 1) {
    const e = Math.min(s + step, toBlock);
    try {
      const logs = (await withBackoff(() =>
        client.request({
          method: "eth_getLogs",
          params: [{ address: filter.address, topics: filter.topics as Hex[], fromBlock: `0x${s.toString(16)}`, toBlock: `0x${e.toString(16)}` }],
        }),
      )) as unknown as { address: Address; topics: Hex[]; data: Hex; blockNumber: Hex; transactionHash: Hex; logIndex: Hex }[];
      for (const l of logs)
        out.push({
          address: l.address.toLowerCase() as Address,
          topics: l.topics,
          data: l.data,
          blockNumber: Number(BigInt(l.blockNumber)),
          transactionHash: l.transactionHash,
          logIndex: Number(BigInt(l.logIndex)),
        });
    } catch (err) {
      const msg = String((err as Error)?.message || err);
      if (/exceeds limit|exceeds defined limit|limit exceeded|too many|query returned more/i.test(msg) && step > 500) {
        out.push(...(await getLogsChunked(filter, s, e, Math.floor(step / 8), ch)));
      } else throw err;
    }
  }
  return out;
}

const tsCache = new Map<string, number>();
export async function blockTimestamp(block: number, ch: ChainProfile = DEFAULT_CHAIN): Promise<number> {
  const k = `${ch.chainId}:${block}`;
  const c = tsCache.get(k);
  if (c !== undefined) return c;
  const b = await withBackoff(() => chainClient(ch).getBlock({ blockNumber: BigInt(block) }));
  const ts = Number(b.timestamp);
  tsCache.set(k, ts);
  if (tsCache.size > 50_000) tsCache.delete(tsCache.keys().next().value as string);
  return ts;
}

export async function blockTimestamps(blocks: number[], ch: ChainProfile = DEFAULT_CHAIN): Promise<Map<number, number>> {
  const uniq = [...new Set(blocks)];
  const ts = await Promise.all(uniq.map((b) => blockTimestamp(b, ch)));
  return new Map(uniq.map((b, i) => [b, ts[i]]));
}

export async function latestBlockNumber(ch: ChainProfile = DEFAULT_CHAIN): Promise<number> {
  return Number(await withBackoff(() => chainClient(ch).getBlockNumber()));
}

export { withBackoff };
export type { Log };
