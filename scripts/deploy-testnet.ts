/**
 * Deploy the AFTERBELL token + WatchRedeemer to the payment network and write
 * data/deployments/<network>.json (addresses, owner, price, deploy tx hashes).
 *
 *   PAYMENT_NETWORK=robinhood-testnet DEPLOYER_PRIVATE_KEY=0x... npm run contracts:deploy:testnet
 *   PAYMENT_NETWORK=local npm run contracts:deploy:testnet          # against `npx hardhat node`
 *
 * Who controls what (documented in docs/TOKEN.md):
 *   - token owner (issuance, faucet)      = deployer
 *   - redeemer owner (pricing, treasury)  = deployer
 *   - treasury (payment recipient)        = TREASURY_ADDRESS or deployer
 */
import "./load-env";
import { mkdirSync, writeFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, parseEther, getAddress, type Hex, type Abi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import artifacts from "@/lib/contracts/artifacts.json";
import { NETWORKS, type NetworkKey } from "@/lib/config/networks";

const key = (process.env.PAYMENT_NETWORK || "robinhood-testnet") as NetworkKey;
if (key === "robinhood-mainnet") throw new Error("Refusing to deploy the test token to mainnet.");
const net = NETWORKS[key];
const rpc = process.env.PAYMENT_RPC_URL || net.publicRpc;
// Hardhat's well-known account #0 is used ONLY for the local dev chain.
const LOCAL_DEV_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const pk = (process.env.DEPLOYER_PRIVATE_KEY || (key === "local" ? LOCAL_DEV_KEY : "")) as Hex;
if (!/^0x[0-9a-fA-F]{64}$/.test(pk)) throw new Error("Set DEPLOYER_PRIVATE_KEY (funded on the payment network). Never commit it.");
const account = privateKeyToAccount(pk);
const chain = { id: net.chainId, name: net.name, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } } as const;
const pub = createPublicClient({ chain, transport: http(rpc) });
const wallet = createWalletClient({ chain, account, transport: http(rpc) });

const chainId = await pub.getChainId();
if (chainId !== net.chainId) throw new Error(`RPC is chain ${chainId}, expected ${net.chainId}`);
const bal = await pub.getBalance({ address: account.address });
console.log(`deployer ${account.address} on ${net.name} (${chainId}), balance ${bal} wei`);
if (bal === 0n) throw new Error("Deployer has no ETH for gas on the payment network. Fund it from the faucet first.");

const treasury = getAddress(process.env.TREASURY_ADDRESS || account.address);
const price = process.env.WATCH_PACKAGE_PRICE || "25";

async function deploy(name: "AfterbellToken" | "WatchRedeemer", args: unknown[]) {
  const a = artifacts[name];
  const hash = await wallet.deployContract({ abi: a.abi as Abi, bytecode: a.bytecode as Hex, args });
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success" || !r.contractAddress) throw new Error(`${name} deploy failed: ${hash}`);
  console.log(`${name} ${r.contractAddress} (tx ${hash})`);
  return { address: r.contractAddress, hash };
}

const token = await deploy("AfterbellToken", [account.address, parseEther("1000000"), true]);
const redeemer = await deploy("WatchRedeemer", [account.address, token.address, treasury]);
const priceHash = await wallet.writeContract({ address: redeemer.address, abi: artifacts.WatchRedeemer.abi as Abi, functionName: "setPackagePrice", args: [1n, parseEther(price)] });
await pub.waitForTransactionReceipt({ hash: priceHash });
console.log(`package 1 priced at ${price} BELL (tx ${priceHash})`);

const out = {
  network: key, chainId, token: token.address, redeemer: redeemer.address, treasury, owner: account.address, packageId: "1", price,
  txs: { token: token.hash, redeemer: redeemer.hash, setPackagePrice: priceHash }, deployedAt: new Date().toISOString(), explorer: net.explorer,
};
mkdirSync("data/deployments", { recursive: true });
writeFileSync(`data/deployments/${key}.json`, JSON.stringify(out, null, 2));
console.log(`wrote data/deployments/${key}.json`);
