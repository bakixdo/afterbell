import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { getAddress, isAddress, parseUnits, type Address } from "viem";
import { NETWORKS, paymentNetwork, type NetworkConfig } from "@/lib/config/networks";

export interface PaymentConfig {
  network: NetworkConfig;
  rpcUrl: string;
  token: Address | null;
  redeemer: Address | null;
  treasury: Address | null;
  packageId: bigint;
  priceDecimal: string;
  priceBase: bigint;
  tokenDecimals: number;
  tokenMeta: TokenMeta;
  confirmations: number;
  orderTtlSec: number;
  watchDays: number;
  cadenceSec: number;
  configured: boolean;
  missing: string[];
  deploymentFile: string | null;
  public: {
    chainId: number;
    networkName: string;
    networkKey: string;
    isTestnet: boolean;
    explorer: string;
    walletRpcUrl: string;
    token: string | null;
    tokenSymbol: string;
    tokenDecimals: number;
    permitName: string;
    permitVersion: string;
    faucet: boolean;
    redeemer: string | null;
    treasury: string | null;
    packageId: string;
    price: string;
    priceBase: string;
    confirmations: number;
    cadenceSec: number;
    watchDays: number;
    configured: boolean;
    missing: string[];
    deployedBy: string | null;
    deployTxs: Record<string, string>;
    sourceVerification: { service: string; match: string; url: string; verifiedAt: string } | null;
  };
}

/** What the payment token is. Defaults describe the test BELL token; a mainnet deployment records USDG's real values. */
export interface TokenMeta { symbol: string; decimals: number; permitName: string; permitVersion: string; faucet: boolean }
const BELL_META: TokenMeta = { symbol: "BELL", decimals: 18, permitName: "AFTERBELL", permitVersion: "1", faucet: true };

interface DeploymentFile {
  chainId: number; token: string; redeemer: string; treasury: string; owner: string; packageId: string; price: string; txs?: Record<string, string>;
  tokenSymbol?: string; tokenDecimals?: number; permitName?: string; permitVersion?: string; faucet?: boolean;
  sourceVerification?: { service: string; match: string; url: string; verifiedAt: string };
}

function readDeployment(net: NetworkConfig): { d: DeploymentFile; file: string } | null {
  const file = join(process.cwd(), "data/deployments", `${net.key}.json`);
  if (!existsSync(file)) return null;
  try {
    const d = JSON.parse(readFileSync(file, "utf8")) as DeploymentFile;
    if (d.chainId !== net.chainId) return null;
    return { d, file };
  } catch {
    return null;
  }
}

const addr = (s?: string | null) => (s && isAddress(s, { strict: false }) ? getAddress(s.toLowerCase()) : null);

export function paymentConfig(): PaymentConfig {
  let network: NetworkConfig;
  try {
    network = paymentNetwork();
  } catch {
    network = NETWORKS["robinhood-testnet"];
  }
  const dep = readDeployment(network);
  const token = addr(process.env.AFTERBELL_TOKEN_ADDRESS) ?? addr(dep?.d.token);
  const redeemer = addr(process.env.WATCH_REDEEMER_ADDRESS) ?? addr(dep?.d.redeemer);
  const treasury = addr(process.env.WATCH_TREASURY_ADDRESS) ?? addr(dep?.d.treasury);
  const packageId = BigInt(process.env.WATCH_PACKAGE_ID || dep?.d.packageId || "1");
  const priceDecimal = process.env.WATCH_PACKAGE_PRICE || dep?.d.price || "25";
  const d = dep?.d;
  const tokenMeta: TokenMeta = {
    symbol: d?.tokenSymbol ?? BELL_META.symbol,
    decimals: d?.tokenDecimals ?? BELL_META.decimals,
    permitName: d?.permitName ?? BELL_META.permitName,
    permitVersion: d?.permitVersion ?? BELL_META.permitVersion,
    faucet: d?.faucet ?? (network.isTestnet || network.key === "local"),
  };
  const tokenDecimals = tokenMeta.decimals;
  const missing: string[] = [];
  if (!token) missing.push("AFTERBELL_TOKEN_ADDRESS");
  if (!redeemer) missing.push("WATCH_REDEEMER_ADDRESS");
  if (!treasury) missing.push("WATCH_TREASURY_ADDRESS");
  const rpcUrl = process.env.PAYMENT_RPC_URL || network.publicRpc;
  const confirmations = Number(process.env.PAYMENT_CONFIRMATIONS || (network.key === "local" ? 1 : 2));
  const cfg: Omit<PaymentConfig, "public"> = {
    network, rpcUrl, token, redeemer, treasury, packageId, priceDecimal, priceBase: parseUnits(priceDecimal, tokenDecimals), tokenDecimals, tokenMeta,
    confirmations, orderTtlSec: Number(process.env.ORDER_TTL_SEC || 900), watchDays: 7, cadenceSec: Number(process.env.WATCH_CADENCE_SEC || 300),
    configured: missing.length === 0, missing, deploymentFile: dep?.file ?? null,
  };
  return {
    ...cfg,
    public: {
      chainId: network.chainId, networkName: network.name, networkKey: network.key, isTestnet: network.isTestnet, explorer: network.explorer,
      walletRpcUrl: process.env.PAYMENT_WALLET_RPC_URL || (network.key === "local" ? rpcUrl : network.publicRpc),
      token, tokenSymbol: tokenMeta.symbol, tokenDecimals, permitName: tokenMeta.permitName, permitVersion: tokenMeta.permitVersion, faucet: tokenMeta.faucet && network.isTestnet !== false && network.key !== "robinhood-mainnet", redeemer, treasury, packageId: packageId.toString(), price: priceDecimal, priceBase: cfg.priceBase.toString(),
      confirmations, cadenceSec: cfg.cadenceSec, watchDays: 7, configured: cfg.configured, missing, deployedBy: dep?.d.owner ?? null, deployTxs: dep?.d.txs ?? {}, sourceVerification: dep?.d.sourceVerification ?? null,
    },
  };
}
