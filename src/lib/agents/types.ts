import type { Evidence } from "@/lib/report/evidence";

export const SPECIALISTS = ["pair", "stock", "flow", "exit", "replay", "verifier"] as const;
export type Specialist = (typeof SPECIALISTS)[number];

export const SPECIALIST_META: Record<Specialist, { title: string; deliverable: string; dependsOn: Specialist[] }> = {
  pair: { title: "Pair", deliverable: "Resolves the address to a supported pool, traded token, quote asset and venue, with contract evidence.", dependsOn: [] },
  stock: { title: "Stock", deliverable: "Paired Stock Token, reference price, time window, data freshness and session limits.", dependsOn: ["pair"] },
  flow: { title: "Flow", deliverable: "Swaps and liquidity changes, as a transaction-linked account of what moved.", dependsOn: ["pair"] },
  exit: { title: "Exit", deliverable: "Quotes and simulates supported paths into USDG for the entered size.", dependsOn: ["pair"] },
  replay: { title: "Replay", deliverable: "Historical timeline from timestamped observations, and where coverage ends.", dependsOn: ["pair"] },
  verifier: { title: "Verifier", deliverable: "Cross-checks identity, provenance, timestamps, simulation status and arithmetic.", dependsOn: ["pair", "stock", "flow", "exit", "replay"] },
};

/** A material statement. `kind: "fact"` must cite evidence; "interpretation" is labelled as such. */
export interface Claim {
  id: string;
  specialist: Specialist;
  kind: "fact" | "interpretation";
  text: string;
  evidenceIds: string[];
}

export interface SpecialistResult<T> {
  status: "ok" | "unsupported" | "partial";
  reason?: string;
  data: T;
  claims: Claim[];
  evidence: Evidence[];
}

export interface RunInput {
  address: string;
  /** decimal string in traded-token units as entered */
  size: string;
}

/* ------------ typed outputs (all integers as decimal strings) ------------ */

export interface TokenOut {
  address: string;
  symbol: string;
  name: string;
  decimals: number;
}

export interface PairData {
  kind: "v2-stock-pair";
  venue: "Uniswap V2";
  pair: string;
  factory: string;
  traded: TokenOut;
  stock: TokenOut & { registryId: string; registryOrigin: "live" | "snapshot" };
  quote: TokenOut;
  tradedIsToken0: boolean;
  reserveTraded: string;
  reserveStock: string;
  /** stock per traded, WAD */
  pairPriceWad: string;
  sizeBase: string;
  block: number;
  blockTimestamp: number;
  resolvedFrom: "pair-address" | "token-address";
  curatedReplayId: string | null;
}

export interface FeedReading {
  name: string;
  proxy: string;
  kind: "market-hours" | "continuous";
  answer: string;
  decimals: number;
  updatedAt: number;
  ageSec: number;
  heartbeatSec: number;
  fresh: boolean;
}

export interface StockData {
  symbol: string;
  address: string;
  feeds: FeedReading[];
  /** USD per stock token, WAD, from the market-hours feed */
  referenceUsdWad: string | null;
  referenceFeed: string | null;
  session: { label: string; key: string; note: string };
  registryMultiplier: string;
  uiMultiplierOnchain: string | null;
  oraclePaused: boolean | null;
  tradingCapabilities: unknown;
  rest: { bid: string; ask: string; generatedAt: string; isTradingHalt: boolean; note: string } | null;
  limitations: string[];
}

export interface FlowEvent {
  kind: "swap" | "mint" | "burn";
  tx: string;
  block: number;
  ts: number;
  logIndex: number;
  /** traded-token delta into the pool (+ = sold into pool), base units */
  tradedDelta: string;
  stockDelta: string;
  actor: string;
}

export interface FlowData {
  window: { fromBlock: number; toBlock: number; fromTs: number; toTs: number; hours: number };
  swaps: number;
  sells: number;
  buys: number;
  netTradedIntoPool: string;
  netStockIntoPool: string;
  reserveStart: { traded: string; stock: string } | null;
  reserveEnd: { traded: string; stock: string };
  pairReturnPpm: string | null;
  largest: FlowEvent[];
  liquidity: FlowEvent[];
  stockLeg: { pool: string; startSqrtPriceX96: string | null; endSqrtPriceX96: string | null; returnPpm: string | null } | null;
}

export interface RouteResult {
  id: string;
  label: string;
  ok: boolean;
  error?: string;
  amountOut: string;
  legs: { venue: string; pool: string; tokenIn: string; tokenOut: string; feePips: number; amountIn: string; amountOut: string; feeIn: string }[];
}

export interface ExitData {
  sizeBase: string;
  block: number;
  blockTimestamp: number;
  quotedAt: string;
  expiresAt: string;
  ttlSec: number;
  routes: RouteResult[];
  best: RouteResult | null;
  status: "simulation-verified" | "quote-only" | "unavailable";
  simulation: { status: string; reason?: string; outputs?: string[]; gasUsed?: string; overrides?: { address: string; kind: string; slot?: string; note: string }[] } | null;
  netUsdg: string | null;
  /** at marginal prices with no fees/impact */
  marginalUsdg: string | null;
  gas: { l2GasUnits: string; l1GasUnits: string | null; gasPriceWei: string; costWei: string; costUsdWad: string | null; ethUsdAnswer: string | null; method: string } | null;
  netAfterGasUsdg: string | null;
  assumptions: string[];
}

export interface ReplayData {
  source: "recorded" | "live";
  replayId: string | null;
  capturedAt: string;
  pinnedBlock: number;
  window: { fromBlock: number; toBlock: number; fromTs: number; toTs: number };
  points: number;
  exitCoverage: { reproduced: number; unavailable: number };
  pairReturnPpm: string | null;
  usdReturnPpm: string | null;
  exitReturnPpm: string | null;
  coverageEnds: string;
  checks: { id: string; ok: boolean; detail: string }[];
  v3Reconstruction: { checked: number; exact: number };
  /** compact series for charts: [ts, pairPriceWad, usdMarkWad|null, usdgOut|null, stale] */
  series: [number, string, string | null, string | null, boolean][];
}

export interface VerifierData {
  accepted: { claimId: string; check: string }[];
  inconsistencies: { check: string; detail: string }[];
  gaps: { check: string; detail: string }[];
  checks: { id: string; label: string; ok: boolean; detail: string }[];
  /** Fresh deterministic exit quote taken just before verification, when the pinned quote outlived its TTL. */
  requote?: {
    block: number; blockTimestamp: number; quotedAt: string; expiresAt: string; ttlSec: number;
    status: ExitData["status"]; route: string | null; netUsdg: string | null; netAfterGasUsdg: string | null; gasUsdWad: string | null;
    pinnedNetUsdg: string | null; driftPpm: string | null; evidenceIds: string[];
  };
}
