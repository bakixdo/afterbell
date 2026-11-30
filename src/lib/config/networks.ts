/**
 * Network + contract registry.
 *
 * Every address here was verified against a public source on 2026-11-15 and is
 * re-checked on-chain by the Pair/Verifier specialists at run time (code exists,
 * token0/token1/factory match). Sources are listed next to each value so the
 * methodology page can render them.
 */
import type { Address } from "viem";

export type NetworkKey = "robinhood-mainnet" | "robinhood-testnet" | "local";

export interface NetworkConfig {
  key: NetworkKey;
  chainId: number;
  name: string;
  /** Public, rate-limited endpoint. Override with env for production. */
  publicRpc: string;
  explorer: string;
  isTestnet: boolean;
  source: string;
}

export const NETWORKS: Record<NetworkKey, NetworkConfig> = {
  "robinhood-mainnet": {
    key: "robinhood-mainnet",
    chainId: 4663,
    name: "Robinhood Chain",
    publicRpc: "https://rpc.mainnet.chain.robinhood.com",
    explorer: "https://robinhoodchain.blockscout.com",
    isTestnet: false,
    source: "https://docs.robinhood.com/chain/connecting/",
  },
  "robinhood-testnet": {
    key: "robinhood-testnet",
    chainId: 46630,
    name: "Robinhood Chain Testnet",
    publicRpc: "https://rpc.testnet.chain.robinhood.com",
    explorer: "https://explorer.testnet.chain.robinhood.com",
    isTestnet: true,
    source: "https://docs.robinhood.com/chain/connecting/",
  },
  local: {
    key: "local",
    chainId: 31337,
    name: "Local dev chain (Hardhat)",
    publicRpc: "http://127.0.0.1:8545",
    explorer: "",
    isTestnet: true,
    source: "hardhat node",
  },
};

/** Analysis always reads Robinhood Chain mainnet. */
export const ANALYSIS_NETWORK = NETWORKS["robinhood-mainnet"];

export function analysisRpcUrl(): string {
  return process.env.ANALYSIS_RPC_URL || ANALYSIS_NETWORK.publicRpc;
}

export function paymentNetwork(): NetworkConfig {
  const key = (process.env.PAYMENT_NETWORK || "robinhood-testnet") as NetworkKey;
  const n = NETWORKS[key];
  if (!n) throw new Error(`Unknown PAYMENT_NETWORK ${key}`);
  if (n.key === "robinhood-mainnet" && process.env.AFTERBELL_ALLOW_MAINNET_PAYMENTS !== "verified") {
    throw new Error("Mainnet payments are disabled until a verified mainnet configuration is provided.");
  }
  return n;
}

export function paymentRpcUrl(): string {
  return process.env.PAYMENT_RPC_URL || paymentNetwork().publicRpc;
}

/** Mainnet (4663) contract addresses with provenance. */
export const MAINNET = {
  USDG: {
    address: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168" as Address,
    decimals: 6,
    symbol: "USDG",
    source: "https://docs.robinhood.com/chain/contracts",
  },
  WETH: {
    address: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73" as Address,
    decimals: 18,
    symbol: "WETH",
    source: "https://docs.robinhood.com/chain/contracts",
  },
  multicall3: "0xcA11bde05977b3631167028862bE2a173976CA11" as Address,
  uniswap: {
    source: "https://developers.uniswap.org/deployments.json",
    v2Factory: "0x8bcEaA40B9AcdfAedF85AdF4FF01F5Ad6517937f" as Address,
    v2Router02: "0x89e5DB8B5aA49aA85AC63f691524311AEB649eba" as Address,
    v3Factory: "0x1f7d7550B1b028f7571E69A784071F0205FD2EfA" as Address,
    v3QuoterV2: "0x33e885eD0Ec9bF04EcfB19341582aADCb4c8A9E7" as Address,
    v3TickLens: "0x7DfD4F31be6814D2906BDE155c3e1B146EAc1468" as Address,
    swapRouter02: "0xCaf681a66D020601342297493863E78C959E5cb2" as Address,
  },
  chainlink: {
    source: "https://reference-data-directory.vercel.app/feeds-robinhood-mainnet.json",
    docs: "https://docs.chain.link/data-feeds/tokenized-equity-feeds/robinhood",
    ethUsd: "0x78F3556b67E17Df817D51Ef5a990cDaF09E8d3A9" as Address,
    usdgUsd: "0x61B7e5650328764B076A108EFF5fa7282a1B9aD2" as Address,
  },
  rhjApi: "https://api.robinhood.com/rhj",
} as const;

/** Uniswap V2 pair fee is fixed at 0.30% (997/1000) in the canonical v2-core. */
export const UNISWAP_V2_FEE_BPS = 30n;
