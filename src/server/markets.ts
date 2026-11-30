/**
 * Live market directory: every indexed Uniswap V2 pool pairing a token with a
 * Robinhood Stock Token, with live reserves (one multicall), Chainlink-based USD
 * liquidity and a 24h pair-denominated move for the deepest pools.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Address, Hex } from "viem";
import { mainnetClient, withBackoff, latestBlockNumber, blockTimestamp, getLogsChunked } from "@/lib/chain/rpc";
import { aggregatorAbi, erc20Abi, v2PairAbi, TOPICS } from "@/lib/chain/abis";
import { sanitizeLabel } from "@/lib/chain/readers";
import { feedsForSymbol } from "@/lib/stock/registry";
import { priceWad, returnPpm, WAD } from "@/lib/math/units";

interface IndexFile { indexedAt: string; headBlock: number; totalPairsScanned: number; pairs: { pair: Address; token0: Address; token1: Address; traded: Address; stock: Address; stockSymbol: string; createdBlock: number }[] }

export interface MarketRow {
  pair: string;
  traded: { address: string; symbol: string; name: string };
  stock: { address: string; symbol: string };
  reserveTraded: string;
  reserveStock: string;
  /** stock per traded token, WAD */
  pairPriceWad: string;
  /** USD per traded token, WAD (null without a stock feed) */
  usdPriceWad: string | null;
  /** 2 × stock side in USD, WAD */
  liquidityUsdWad: string | null;
  change24hPpm: string | null;
  createdBlock: number;
}

export interface MarketsSnapshot {
  block: number;
  blockTimestamp: number;
  indexedAt: string;
  totalPairsScanned: number;
  pools: number;
  stocksCovered: number;
  rows: MarketRow[];
}

let cache: { at: number; v: MarketsSnapshot } | null = null;
const metaCache = new Map<string, { symbol: string; name: string }>();
let inflight: Promise<MarketsSnapshot> | null = null;

function loadIndex(): IndexFile {
  return JSON.parse(readFileSync(join(/*turbopackIgnore: true*/ process.cwd(), "data/markets/v2-stock-pairs.json"), "utf8"));
}

async function compute(): Promise<MarketsSnapshot> {
  const idx = loadIndex();
  const c = mainnetClient();
  const block = BigInt((await latestBlockNumber()) - 2);
  const ts = await blockTimestamp(Number(block));
  const reserves = await withBackoff(() => c.multicall({ contracts: idx.pairs.map((p) => ({ address: p.pair, abi: v2PairAbi, functionName: "getReserves" as const })), blockNumber: block, allowFailure: true }));
  // token metadata (untrusted strings, sanitized), fetched once per process
  const need = [...new Set(idx.pairs.map((p) => p.traded))].filter((a) => !metaCache.has(a.toLowerCase()));
  if (need.length) {
    const res = await withBackoff(() => c.multicall({ contracts: need.flatMap((a) => [{ address: a, abi: erc20Abi, functionName: "symbol" as const }, { address: a, abi: erc20Abi, functionName: "name" as const }]), blockNumber: block, allowFailure: true }));
    need.forEach((a, i) => {
      const sym = res[2 * i].status === "success" ? sanitizeLabel(String(res[2 * i].result), 14) : "?";
      const name = res[2 * i + 1].status === "success" ? sanitizeLabel(String(res[2 * i + 1].result), 40) : sym;
      metaCache.set(a.toLowerCase(), { symbol: sym, name });
    });
  }
  // stock USD from each Stock Token's market-hours Chainlink feed
  const stocks = [...new Set(idx.pairs.map((p) => p.stockSymbol))];
  const feeds = stocks.map((s) => ({ s, f: feedsForSymbol(s).find((x) => x.kind === "market-hours") ?? feedsForSymbol(s)[0] })).filter((x) => x.f);
  const answers = await withBackoff(() => c.multicall({ contracts: feeds.map((x) => ({ address: x.f!.proxy, abi: aggregatorAbi, functionName: "latestRoundData" as const })), blockNumber: block, allowFailure: true }));
  const stockUsd = new Map<string, bigint>();
  feeds.forEach((x, i) => {
    const r = answers[i];
    if (r.status === "success") stockUsd.set(x.s, ((r.result as readonly bigint[])[1] * WAD) / 10n ** BigInt(x.f!.decimals));
  });
  const rows: MarketRow[] = [];
  idx.pairs.forEach((p, i) => {
    const r = reserves[i];
    if (r.status !== "success") return;
    const [r0, r1] = r.result as readonly [bigint, bigint, number];
    const tradedIs0 = p.token0.toLowerCase() === p.traded.toLowerCase();
    const [rT, rS] = tradedIs0 ? [r0, r1] : [r1, r0];
    if (rT === 0n || rS === 0n) return;
    const pp = priceWad(rT, 18, rS, 18);
    const usd = stockUsd.get(p.stockSymbol);
    const meta = metaCache.get(p.traded.toLowerCase()) ?? { symbol: "?", name: "?" };
    rows.push({
      pair: p.pair, traded: { address: p.traded, symbol: meta.symbol, name: meta.name }, stock: { address: p.stock, symbol: p.stockSymbol },
      reserveTraded: rT.toString(), reserveStock: rS.toString(), pairPriceWad: pp.toString(),
      usdPriceWad: usd ? ((pp * usd) / WAD).toString() : null,
      liquidityUsdWad: usd ? ((2n * rS * usd) / WAD).toString() : null,
      change24hPpm: null, createdBlock: p.createdBlock,
    });
  });
  rows.sort((a, b) => (BigInt(b.liquidityUsdWad ?? "0") > BigInt(a.liquidityUsdWad ?? "0") ? 1 : -1));
  // 24h pair move for the deepest pools: reserves at the last Sync before (now − 24h)
  const from = Number(block) - Math.round(86400 * 9.3);
  await Promise.all(rows.slice(0, 16).map(async (row) => {
    try {
      const logs = await getLogsChunked({ address: row.pair as Address, topics: [TOPICS.v2Sync as Hex] }, from - 1_500_000, from);
      const last = logs.at(-1);
      if (!last) return;
      const p = idx.pairs.find((x) => x.pair === row.pair)!;
      const a = BigInt("0x" + last.data.slice(2, 66)), b = BigInt("0x" + last.data.slice(66, 130));
      const tradedIs0 = p.token0.toLowerCase() === p.traded.toLowerCase();
      const [rT, rS] = tradedIs0 ? [a, b] : [b, a];
      row.change24hPpm = returnPpm(priceWad(rT, 18, rS, 18), BigInt(row.pairPriceWad))?.toString() ?? null;
    } catch {
      /* leave null */
    }
  }));
  return { block: Number(block), blockTimestamp: ts, indexedAt: idx.indexedAt, totalPairsScanned: idx.totalPairsScanned, pools: rows.length, stocksCovered: new Set(rows.map((r) => r.stock.symbol)).size, rows };
}

export async function marketsSnapshot(): Promise<MarketsSnapshot | null> {
  if (cache && Date.now() - cache.at < 90_000) return cache.v;
  if (!inflight) inflight = compute().then((v) => (cache = { at: Date.now(), v }, v)).finally(() => (inflight = null));
  try {
    return await inflight;
  } catch {
    return cache?.v ?? null;
  }
}
