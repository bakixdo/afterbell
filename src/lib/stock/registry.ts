import { getAddress, type Address } from "viem";
import assetsSnapshot from "../../../data/sources/rhj-assets.json";
import feedsSnapshot from "../../../data/sources/chainlink-robinhood-feeds.json";
import { ANALYSIS_NETWORK, MAINNET } from "@/lib/config/networks";

export interface StockAsset {
  id: string;
  symbol: string;
  name: string;
  decimals: number;
  address: Address;
  chainId: number;
  currentMultiplier: string;
  pendingMultiplier: string;
  status: string;
  tradingCapabilities: unknown;
}

export interface FeedInfo {
  name: string;
  proxy: Address;
  aggregator: Address;
  decimals: number;
  heartbeatSec: number;
  /** "us_equities_24/5" for market-hours feeds; undefined for the 24/7 variants */
  marketHours?: string;
  kind: "market-hours" | "continuous";
}

type AssetsFile = { source: string; capturedAt: string; assets: { id: string; tokenSymbol: string; tokenName: string; tokenDecimals?: number; deployments: { contractAddress: string; chainId: number }[]; currentMultiplier: string; pendingMultiplier: string; status: string; tradingCapabilities?: unknown }[] };
type FeedsFile = { source: string; capturedAt: string; feeds: { name: string; proxyAddress: string; contractAddress: string; decimals: number; heartbeat: number; marketHours?: string }[] };

function indexAssets(file: AssetsFile): Map<string, StockAsset> {
  const m = new Map<string, StockAsset>();
  for (const a of file.assets) {
    for (const d of a.deployments) {
      if (d.chainId !== ANALYSIS_NETWORK.chainId) continue;
      m.set(d.contractAddress.toLowerCase(), {
        id: a.id,
        symbol: a.tokenSymbol,
        name: a.tokenName,
        decimals: a.tokenDecimals ?? 18,
        address: getAddress(d.contractAddress),
        chainId: d.chainId,
        currentMultiplier: a.currentMultiplier,
        pendingMultiplier: a.pendingMultiplier,
        status: a.status,
        tradingCapabilities: a.tradingCapabilities ?? null,
      });
    }
  }
  return m;
}

let live: { at: number; map: Map<string, StockAsset>; source: "live" } | null = null;
const snapshot = { map: indexAssets(assetsSnapshot as AssetsFile), capturedAt: (assetsSnapshot as AssetsFile).capturedAt };

export const REGISTRY_SOURCE = (assetsSnapshot as AssetsFile).source;
export const FEEDS_SOURCE = (feedsSnapshot as FeedsFile).source;

/** Live RHJ registry (cached 10 min); falls back to the bundled snapshot. */
export async function stockRegistry(): Promise<{ map: Map<string, StockAsset>; origin: "live" | "snapshot"; capturedAt: string }> {
  if (live && Date.now() - live.at < 600_000) return { map: live.map, origin: "live", capturedAt: new Date(live.at).toISOString() };
  if (process.env.AFTERBELL_OFFLINE !== "1") {
    try {
      const r = await fetch(`${MAINNET.rhjApi}/assets`, { signal: AbortSignal.timeout(8000) });
      if (r.ok) {
        const j = (await r.json()) as AssetsFile;
        const map = indexAssets(j);
        if (map.size > 0) {
          live = { at: Date.now(), map, source: "live" };
          return { map, origin: "live", capturedAt: new Date().toISOString() };
        }
      }
    } catch {
      /* fall through to snapshot */
    }
  }
  return { map: snapshot.map, origin: "snapshot", capturedAt: snapshot.capturedAt };
}

export function stockBySnapshot(address: string): StockAsset | undefined {
  return snapshot.map.get(address.toLowerCase());
}

/** Chainlink feeds for a stock symbol, matched by the directory's naming ("Robinhood NVDA / USD", "Robinhood NVDA (24/7)"). */
export function feedsForSymbol(symbol: string): FeedInfo[] {
  const out: FeedInfo[] = [];
  for (const f of (feedsSnapshot as FeedsFile).feeds) {
    if (f.name === `Robinhood ${symbol} / USD` || f.name === `Robinhood ${symbol}-USD`) {
      out.push({ name: f.name, proxy: getAddress(f.proxyAddress), aggregator: getAddress(f.contractAddress), decimals: f.decimals, heartbeatSec: f.heartbeat, marketHours: f.marketHours, kind: "market-hours" });
    } else if (f.name === `Robinhood ${symbol} (24/7)`) {
      out.push({ name: f.name, proxy: getAddress(f.proxyAddress), aggregator: getAddress(f.contractAddress), decimals: f.decimals, heartbeatSec: f.heartbeat, marketHours: f.marketHours, kind: "continuous" });
    }
  }
  return out;
}

/** Returns a description if `symbol` equals a registered Stock Token symbol (or USDG/WETH) at a different address. */
export function symbolCollision(symbol: string, address: string): string | null {
  const sym = symbol.trim().toUpperCase();
  if (sym === "USDG" && address.toLowerCase() !== MAINNET.USDG.address.toLowerCase()) return "the USDG stablecoin";
  if (sym === "WETH" && address.toLowerCase() !== MAINNET.WETH.address.toLowerCase()) return "Robinhood Chain WETH";
  for (const a of snapshot.map.values()) if (a.symbol.toUpperCase() === sym && a.address.toLowerCase() !== address.toLowerCase()) return `the ${a.symbol} Robinhood Stock Token`;
  return null;
}
