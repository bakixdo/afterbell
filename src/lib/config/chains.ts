/**
 * Analysis chain profiles. One profile per chain AFTERBELL can read.
 *
 * Every address is listed with its public source and is re-checked on-chain by
 * `npm run chain:probe -- <key>` (code exists, quoter.factory() and WETH9() match,
 * stablecoin decimals and symbol). Assets are matched by address + chain ID, never by symbol.
 *
 * Robinhood Chain values are the same ones in MAINNET (networks.ts); its behaviour is unchanged.
 */
import type { Address } from "viem";
import { MAINNET, NETWORKS } from "./networks";

export type ChainKey = "robinhood" | "elysium";

export interface TokenRef {
  address: Address;
  symbol: string;
  decimals: number;
  source: string;
}

export interface ChainProfile {
  key: ChainKey;
  chainId: number;
  name: string;
  /** Public endpoint; override per chain with RPC_URL_<KEY> (robinhood also honours ANALYSIS_RPC_URL). */
  publicRpc: string;
  explorer: string;
  /** Path appended to `explorer` for a block / address / tx. */
  explorerPaths: { block: string; address: string; tx: string };
  source: string;
  native: { symbol: string; name: string };
  /** The asset exits are priced in. */
  quote: TokenRef;
  /** Wrapped native token, used as the one allowed intermediate hop. */
  wrappedNative: TokenRef;
  multicall3: Address;
  uniswap: {
    source: string;
    v2Factory: Address;
    v3Factory: Address;
    v3QuoterV2: Address;
    v3TickLens: Address;
    swapRouter02: Address;
    /** Present where Uniswap V4 is deployed. Not quoted yet. */
    v4?: { poolManager: Address; stateView: Address; quoter: Address };
  };
  /** How the native gas token is priced in USD for gas costs. */
  /** Chainlink feed, or the best official route quote for one wrapped native token (quote asset taken at $1). */
  nativeUsd: { kind: "chainlink"; feed: Address } | { kind: "best-route" };
  /** Arbitrum Orbit chains expose NodeInterface for the L1/parent data fee. */
  arbitrumNodeInterface: boolean;
  /** Robinhood Stock Token registry + Chainlink equity feeds exist on this chain. */
  stockTokens: boolean;
  /** Approximate blocks per second, for converting time windows to block ranges. */
  blocksPerSec: number;
}

const rh = NETWORKS["robinhood-mainnet"];

export const CHAINS: Record<ChainKey, ChainProfile> = {
  robinhood: {
    key: "robinhood",
    chainId: rh.chainId,
    name: rh.name,
    publicRpc: rh.publicRpc,
    explorer: rh.explorer,
    explorerPaths: { block: "/block/", address: "/address/", tx: "/tx/" },
    source: rh.source,
    native: { symbol: "ETH", name: "Ether" },
    quote: { ...MAINNET.USDG },
    wrappedNative: { ...MAINNET.WETH },
    multicall3: MAINNET.multicall3,
    uniswap: {
      source: MAINNET.uniswap.source,
      v2Factory: MAINNET.uniswap.v2Factory,
      v3Factory: MAINNET.uniswap.v3Factory,
      v3QuoterV2: MAINNET.uniswap.v3QuoterV2,
      v3TickLens: MAINNET.uniswap.v3TickLens,
      swapRouter02: MAINNET.uniswap.swapRouter02,
    },
    nativeUsd: { kind: "chainlink", feed: MAINNET.chainlink.ethUsd },
    arbitrumNodeInterface: true,
    stockTokens: true,
    blocksPerSec: 9.3,
  },
  /**
   * Kinetiq Elysium: Arbitrum Orbit L2 settling to HyperEVM (chain 999), gas in HYPE.
   * Uniswap addresses: Uniswap/sdks PR #782 (sdk-core addresses.ts, weth9.ts), verified on-chain 2026-12-01.
   * USDC: Circle-issued token on Elysium, 6 decimals, read on-chain.
   */
  elysium: {
    key: "elysium",
    chainId: 99901,
    name: "Elysium",
    publicRpc: "https://rpc.elysium.kinetiq.xyz",
    explorer: "https://elysium.kinetiq.xyz/explorer",
    explorerPaths: { block: "/block/", address: "/address/", tx: "/tx/" },
    source: "https://elysium.kinetiq.xyz/docs/connecting-to-elysium",
    native: { symbol: "HYPE", name: "HYPE" },
    quote: { address: "0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65", symbol: "USDC", decimals: 6, source: "https://docs.bitquery.io/docs/blockchain/elysium/" },
    wrappedNative: { address: "0xbA876237B0F021A6c6D852d6c26E107997cC5E81", symbol: "WHYPE", decimals: 18, source: "https://github.com/Uniswap/sdks/pull/782" },
    multicall3: "0xcA11bde05977b3631167028862bE2a173976CA11",
    uniswap: {
      source: "https://github.com/Uniswap/sdks/pull/782",
      v2Factory: "0xBbBcC62853a5fA27b93d6Bab3E6F7ce841E25Df2",
      v3Factory: "0x1707327F626496A7b5b3872e7E4d2879Df7d7a9f",
      v3QuoterV2: "0x204FAca1764B154221e35c0d20aBb3c525710498",
      v3TickLens: "0x58ead433EA99708604C4dD7c9b7E80C70976E202",
      swapRouter02: "0x2d01411773c8C24805306E89A41F7855C3c4Fe65",
      v4: {
        poolManager: "0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1",
        stateView: "0x27eD73aE0652fdCf71d6793412A7525f32bE9dfE",
        quoter: "0x379F556c5a748BD7Cc9baF0F7A344094Ac1814f5",
      },
    },
    nativeUsd: { kind: "best-route" },
    arbitrumNodeInterface: true,
    stockTokens: false,
    blocksPerSec: 9.9,
  },
};

export const DEFAULT_CHAIN = CHAINS.robinhood;

export function chainByKey(key: string | null | undefined): ChainProfile {
  if (!key) return DEFAULT_CHAIN;
  const c = (CHAINS as Record<string, ChainProfile>)[key];
  if (!c) throw new Error(`Unknown chain "${key}". Supported: ${Object.keys(CHAINS).join(", ")}`);
  return c;
}

export function chainById(id: number): ChainProfile | null {
  return Object.values(CHAINS).find((c) => c.chainId === id) ?? null;
}

export function chainRpcUrl(ch: ChainProfile): string {
  const own = process.env[`RPC_URL_${ch.key.toUpperCase()}`];
  if (own) return own;
  if (ch.key === "robinhood" && process.env.ANALYSIS_RPC_URL) return process.env.ANALYSIS_RPC_URL;
  return ch.publicRpc;
}

export function explorerUrl(ch: ChainProfile, kind: "block" | "address" | "tx", id: string | number): string {
  return `${ch.explorer}${ch.explorerPaths[kind]}${id}`;
}
