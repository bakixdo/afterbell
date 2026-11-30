/** On-disk format of a recorded mainnet replay (all integers as decimal strings). */
export interface ReplayCapture {
  schema: "afterbell.replay.v1";
  id: string;
  label: "Recorded mainnet replay";
  capturedAt: string;
  chainId: number;
  rpc: string;
  pinnedBlock: number;
  pinnedTimestamp: number;
  window: { fromBlock: number; toBlock: number; fromTs: number; toTs: number };
  market: {
    venue: "uniswap-v2";
    pair: string;
    factory: string;
    token0: string;
    token1: string;
    traded: TokenRef;
    stock: TokenRef & { registryId: string; multiplier: string; registrySource: string };
    quote: TokenRef;
    tradedIsToken0: boolean;
  };
  route: RouteLeg[];
  v2: {
    syncBeforeWindow: V2Sync;
    syncs: V2Sync[];
    swaps: V2Swap[];
    mints: V2Liq[];
    burns: V2Liq[];
  };
  v3: {
    pool: string;
    token0: string;
    token1: string;
    fee: number;
    tickSpacing: number;
    head: { sqrtPriceX96: string; tick: number; liquidity: string };
    headTicks: [number, string, string][]; // tick, liquidityNet, liquidityGross
    coveredRange: [number, number];
    mintsBurns: V3MintBurn[];
    swaps: V3Swap[];
    /** "tx:logIndex>tx:logIndex" pairs proven adjacent (no other pool swap between them) */
    consecutive: string[];
  };
  feeds: { market: FeedSeries; continuous?: FeedSeries; usdg?: FeedSeries };
  points: { block: number; ts: number }[];
  blockTs: Record<string, number>;
  checks: CaptureCheck[];
  sources: { label: string; url: string }[];
}

export interface TokenRef {
  address: string;
  symbol: string;
  name: string;
  decimals: number;
}
export interface RouteLeg {
  venue: "uniswap-v2" | "uniswap-v3";
  pool: string;
  tokenIn: string;
  tokenOut: string;
  /** fee in pips (1e-6): v2 = 3000, v3 = pool fee */
  feePips: number;
}
export interface V2Sync { block: number; logIndex: number; tx: string; reserve0: string; reserve1: string }
export interface V2Swap { block: number; logIndex: number; tx: string; sender: string; to: string; amount0In: string; amount1In: string; amount0Out: string; amount1Out: string }
export interface V2Liq { block: number; logIndex: number; tx: string; sender: string; amount0: string; amount1: string }
export interface V3MintBurn { block: number; logIndex: number; tx: string; kind: "mint" | "burn"; tickLower: number; tickUpper: number; amount: string }
export interface V3Swap { block: number; logIndex: number; tx: string; amount0: string; amount1: string; sqrtPriceX96: string; liquidity: string; tick: number }
export interface FeedSeries {
  name: string;
  proxy: string;
  decimals: number;
  heartbeatSec: number;
  kind: "market-hours" | "continuous";
  rounds: { roundId: string; answer: string; updatedAt: number }[];
}
export interface CaptureCheck { id: string; label: string; ok: boolean; detail: string }

/** Derived (deterministic) replay timeline for a given position size. */
export interface ReplayPoint {
  block: number;
  ts: number;
  session: string;
  reserveTraded: string;
  reserveStock: string;
  /** stock per traded token, WAD */
  pairPriceWad: string;
  pairReturnPpm: string | null;
  /** stock token USD from market-hours feed, WAD */
  stockUsdWad: string | null;
  stockFeedAgeSec: number | null;
  stockFeedStale: boolean;
  stockUsdContinuousWad: string | null;
  /** position USD mark, WAD */
  usdMarkWad: string | null;
  usdReturnPpm: string | null;
  exit: ExitPoint;
  exitReturnPpm: string | null;
  /** v2 traded/stock swaps in (prev point, this point] */
  flowCount: number;
}
export interface ExitPoint {
  status: "reproduced" | "unavailable";
  reason?: string;
  stockOut?: string;
  usdgOut?: string;
  v2FeeTraded?: string;
  v3FeeStock?: string;
  ticksCrossed?: number;
}
