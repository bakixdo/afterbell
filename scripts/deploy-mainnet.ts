/**
 * Deploy WatchRedeemer to Robinhood Chain mainnet (4663) with USDG as the payment token,
 * and write data/deployments/robinhood-mainnet.json.
 *
 * No AFTERBELL token is deployed on mainnet: watches are paid in USDG, a real stablecoin
 * users already hold. AFTERBELL does not issue or control the payment token.
 *
 *   AFTERBELL_ALLOW_MAINNET_PAYMENTS=verified \
 *   DEPLOYER_PRIVATE_KEY=0x…            (dedicated deploy wallet with a little ETH for gas)
 *   TREASURY_ADDRESS=0x…                (receives USDG payments — required, no default)
 *   WATCH_PACKAGE_PRICE=5               (USDG per 7-day watch — required, no default)
 *   [OWNER_ADDRESS=0x…]                 (hand contract ownership to this wallet after setup)
 *   [DRY_RUN=1]                         (verify everything and print the cost; send nothing)
 *   npm run contracts:deploy:mainnet
 *
 * For a rehearsal against a local fork: PAYMENT_RPC_URL=http://127.0.0.1:8547 DEPLOYMENT_OUT=var/fork-deployment.json
 */
import "./load-env";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  createPublicClient, createWalletClient, encodeAbiParameters, formatEther, getAddress, http, isAddress, keccak256,
  parseAbi, parseUnits, toHex, type Abi, type Address, type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import artifacts from "@/lib/contracts/artifacts.json";
import { MAINNET, NETWORKS } from "@/lib/config/networks";

const fail = (m: string): never => { console.error(`✗ ${m}`); process.exit(1); };

if (process.env.AFTERBELL_ALLOW_MAINNET_PAYMENTS !== "verified")
  fail("Mainnet payments are gated. Set AFTERBELL_ALLOW_MAINNET_PAYMENTS=verified to confirm you accept that WatchRedeemer is unaudited.");

const net = NETWORKS["robinhood-mainnet"];
const rpc = process.env.PAYMENT_RPC_URL || net.publicRpc;
const out = process.env.DEPLOYMENT_OUT || `data/deployments/${net.key}.json`;
const dryRun = process.env.DRY_RUN === "1";

// accept the key with or without 0x and surrounding quotes, as wallets export it either way
const pkRaw = (process.env.DEPLOYER_PRIVATE_KEY || "").trim().replace(/^["']|["']$/g, "");
const pk = (pkRaw && !pkRaw.startsWith("0x") ? `0x${pkRaw}` : pkRaw) as Hex;
if (!/^0x[0-9a-fA-F]{64}$/.test(pk)) fail("Set DEPLOYER_PRIVATE_KEY (a dedicated deploy wallet). Never commit it.");
const treasuryRaw = process.env.TREASURY_ADDRESS || "";
if (!isAddress(treasuryRaw, { strict: false })) fail("Set TREASURY_ADDRESS: the wallet that receives USDG payments.");
const price = process.env.WATCH_PACKAGE_PRICE || "";
if (!/^\d+(\.\d{1,6})?$/.test(price) || Number(price) <= 0) fail("Set WATCH_PACKAGE_PRICE in USDG, e.g. 5 or 2.50.");
const ownerRaw = process.env.OWNER_ADDRESS || "";
if (ownerRaw && !isAddress(ownerRaw, { strict: false })) fail("OWNER_ADDRESS is not an address.");

const account = privateKeyToAccount(pk);
const treasury = getAddress(treasuryRaw.toLowerCase());
const finalOwner = ownerRaw ? getAddress(ownerRaw.toLowerCase()) : account.address;
const chain = { id: net.chainId, name: net.name, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } } as const;
const pub = createPublicClient({ chain, transport: http(rpc) });
const wallet = createWalletClient({ chain, account, transport: http(rpc) });

/* ---- 1. the chain and the payment token are what we think they are ---- */
const chainId = await pub.getChainId();
if (chainId !== net.chainId) fail(`RPC ${rpc} is chain ${chainId}, expected ${net.chainId}.`);
const usdg: Address = MAINNET.USDG.address;
if (!(await pub.getCode({ address: usdg }))) fail(`No contract at USDG ${usdg}.`);
const erc20 = parseAbi([
  "function name() view returns (string)", "function symbol() view returns (string)", "function decimals() view returns (uint8)",
  "function DOMAIN_SEPARATOR() view returns (bytes32)",
]);
const [name, symbol, decimals, domainSeparator] = await Promise.all([
  pub.readContract({ address: usdg, abi: erc20, functionName: "name" }),
  pub.readContract({ address: usdg, abi: erc20, functionName: "symbol" }),
  pub.readContract({ address: usdg, abi: erc20, functionName: "decimals" }),
  pub.readContract({ address: usdg, abi: erc20, functionName: "DOMAIN_SEPARATOR" }),
]);
if (symbol !== MAINNET.USDG.symbol || decimals !== MAINNET.USDG.decimals) fail(`Token at ${usdg} is ${symbol}/${decimals}, expected USDG/6.`);
// USDG exposes no version()/eip712Domain(); recover the permit version from its domain separator so wallet signatures match.
const DOMAIN_TYPEHASH = keccak256(toHex("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"));
const permitVersion = ["1", "2", "3"].find((v) =>
  keccak256(encodeAbiParameters(
    [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "address" }],
    [DOMAIN_TYPEHASH, keccak256(toHex(name)), keccak256(toHex(v)), BigInt(chainId), usdg],
  )) === domainSeparator);
if (!permitVersion) fail(`Could not match USDG's EIP-712 domain; permit checkout would fail. Domain separator ${domainSeparator}.`);
console.log(`✓ chain ${chainId} · payment token ${symbol} (${name}) ${usdg} · ${decimals} decimals · permit version ${permitVersion}`);

/* ---- 2. cost ---- */
const priceBase = parseUnits(price, decimals);
const bal = await pub.getBalance({ address: account.address });
const gasPrice = await pub.getGasPrice();
const redeemerArt = artifacts.WatchRedeemer;
const deployGas = await pub.estimateGas({ account, data: (redeemerArt.bytecode + encodeAbiParameters(
  [{ type: "address" }, { type: "address" }, { type: "address" }], [account.address, usdg, treasury]).slice(2)) as Hex });
const totalGas = deployGas + 120_000n + (finalOwner !== account.address ? 60_000n : 0n);   // + setPackagePrice (+ transferOwnership)
const estCost = (totalGas * gasPrice * 3n) / 2n;                                              // 1.5x headroom
console.log(`✓ deployer ${account.address} · balance ${formatEther(bal)} ETH · estimated cost ≤ ${formatEther(estCost)} ETH`);
console.log(`  treasury ${treasury} · owner after setup ${finalOwner} · price ${price} USDG (${priceBase} base units) per 7-day watch`);
if (bal < estCost) fail(`Deployer needs at least ${formatEther(estCost)} ETH on ${net.name} for gas.`);
if (dryRun) { console.log("DRY_RUN=1: nothing sent."); process.exit(0); }

/* ---- 3. deploy, price, optionally hand over ownership ---- */
const send = async (label: string, hash: Hex) => {
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") fail(`${label} reverted: ${hash}`);
  console.log(`✓ ${label} (tx ${hash})`);
  return r;
};
const deployHash = await wallet.deployContract({ abi: redeemerArt.abi as Abi, bytecode: redeemerArt.bytecode as Hex, args: [account.address, usdg, treasury] });
const deployed = await send("WatchRedeemer deployed", deployHash);
const redeemer = deployed.contractAddress!;
const priceHash = await wallet.writeContract({ address: redeemer, abi: redeemerArt.abi as Abi, functionName: "setPackagePrice", args: [1n, priceBase] });
await send(`package 1 priced at ${price} USDG`, priceHash);
let ownerHash: Hex | undefined;
if (finalOwner !== account.address) {
  ownerHash = await wallet.writeContract({ address: redeemer, abi: redeemerArt.abi as Abi, functionName: "transferOwnership", args: [finalOwner] });
  await send(`ownership transferred to ${finalOwner}`, ownerHash);
}

/* ---- 4. read back what is on chain before recording it ---- */
const rAbi = parseAbi(["function token() view returns (address)", "function treasury() view returns (address)", "function owner() view returns (address)", "function packagePrice(uint256) view returns (uint256)"]);
const [onToken, onTreasury, onOwner, onPrice] = await Promise.all([
  pub.readContract({ address: redeemer, abi: rAbi, functionName: "token" }),
  pub.readContract({ address: redeemer, abi: rAbi, functionName: "treasury" }),
  pub.readContract({ address: redeemer, abi: rAbi, functionName: "owner" }),
  pub.readContract({ address: redeemer, abi: rAbi, functionName: "packagePrice", args: [1n] }),
]);
if (getAddress(onToken) !== usdg || getAddress(onTreasury) !== treasury || getAddress(onOwner) !== finalOwner || onPrice !== priceBase)
  fail(`On-chain state does not match: token ${onToken} treasury ${onTreasury} owner ${onOwner} price ${onPrice}`);
console.log("✓ on-chain state verified");

const record = {
  network: net.key, chainId, token: usdg, tokenSymbol: symbol, tokenDecimals: decimals, permitName: name, permitVersion, faucet: false,
  redeemer, treasury, owner: finalOwner, deployer: account.address, packageId: "1", price,
  txs: { redeemer: deployHash, setPackagePrice: priceHash, ...(ownerHash ? { transferOwnership: ownerHash } : {}) },
  deployedAt: new Date().toISOString(), explorer: net.explorer,
};
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(record, null, 2));
console.log(`wrote ${out}\n${net.explorer}/address/${redeemer}`);
