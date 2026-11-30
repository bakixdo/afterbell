import { createPublicClient, http, type Address, type Hex, type PublicClient, type Log } from "viem";
import { analysisRpcUrl, ANALYSIS_NETWORK } from "@/lib/config/networks";

/** Minimal chain definition for Robinhood Chain mainnet (viem doesn't need more for reads). */
export const robinhoodMainnet = {
  id: ANALYSIS_NETWORK.chainId,
  name: ANALYSIS_NETWORK.name,
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [ANALYSIS_NETWORK.publicRpc] } },
  blockExplorers: { default: { name: "Blockscout", url: ANALYSIS_NETWORK.explorer } },
  contracts: { multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" as Address } },
} as const;

let _client: PublicClient | null = null;

export function mainnetClient(): PublicClient {
  if (_client) return _client;
  _client = createPublicClient({
    chain: robinhoodMainnet,
    transport: http(analysisRpcUrl(), {
      retryCount: 5,
      retryDelay: 600,
      timeout: 45_000,
      batch: { batchSize: 20, wait: 8 },
    }),
  }) as PublicClient;
  return _client;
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
      const retryable = /429|Too Many|timeout|ECONNRESET|fetch failed|503|502/i.test(msg);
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
): Promise<RawLog[]> {
  const client = mainnetClient();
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
      if (/exceeds limit|too many|query returned more/i.test(msg) && step > 500) {
        out.push(...(await getLogsChunked(filter, s, e, Math.floor(step / 8))));
      } else throw err;
    }
  }
  return out;
}

const tsCache = new Map<number, number>();
export async function blockTimestamp(block: number): Promise<number> {
  const c = tsCache.get(block);
  if (c !== undefined) return c;
  const b = await withBackoff(() => mainnetClient().getBlock({ blockNumber: BigInt(block) }));
  const ts = Number(b.timestamp);
  tsCache.set(block, ts);
  return ts;
}

export async function blockTimestamps(blocks: number[]): Promise<Map<number, number>> {
  const uniq = [...new Set(blocks)];
  await Promise.all(uniq.map((b) => blockTimestamp(b)));
  return new Map(uniq.map((b) => [b, tsCache.get(b)!]));
}

export async function latestBlockNumber(): Promise<number> {
  return Number(await withBackoff(() => mainnetClient().getBlockNumber()));
}

export { withBackoff };
export type { Log };
