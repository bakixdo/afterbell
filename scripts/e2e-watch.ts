/**
 * End-to-end watch payment test through the HTTP API against the configured
 * payment chain (local hardhat node or Robinhood testnet).
 *   BASE_URL=http://localhost:3107 PAYER_KEY=0x.. OTHER_KEY=0x.. npx tsx scripts/e2e-watch.ts
 * On the local chain, Hardhat's public test keys #1/#2 are used by default.
 */
import "./load-env";
import { createPublicClient, createWalletClient, http, parseAbi, parseSignature, encodeFunctionData, keccak256, type Hex, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { createSiweMessage } from "viem/siwe";

const BASE = process.env.BASE_URL || "http://localhost:3107";
const cfg = await (await fetch(`${BASE}/api/watch/config`)).json();
const isLocal = cfg.networkKey === "local";
const PAYER = (process.env.PAYER_KEY || (isLocal ? "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" : "")) as Hex;
const OTHER = (process.env.OTHER_KEY || (isLocal ? "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804270ab365" : "")) as Hex;
if (!PAYER || !OTHER) throw new Error("Set PAYER_KEY and OTHER_KEY (funded on the payment network).");
const rpc = process.env.PAYMENT_RPC_URL || cfg.walletRpcUrl;
const chain = { id: cfg.chainId, name: cfg.networkName, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } } as const;
const pub = createPublicClient({ chain, transport: http(rpc) });
const tokenAbi = parseAbi(["function claimTestTokens()", "function balanceOf(address) view returns (uint256)", "function nonces(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)"]);
const redeemerAbi = parseAbi(["function redeemWithPermit(bytes32,uint256,uint256,uint256,uint256,uint8,bytes32,bytes32)", "function redeem(bytes32,uint256,uint256,uint256)"]);

let pass = 0, fail = 0;
const results: { name: string; ok: boolean; detail: string }[] = [];
function check(name: string, ok: boolean, detail = "") {
  results.push({ name, ok, detail });
  if (ok) pass++; else fail++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
}

class Session {
  cookie = "";
  constructor(public key: Hex) {}
  get account() { return privateKeyToAccount(this.key); }
  async req(path: string, body?: unknown, method = body === undefined ? "GET" : "POST") {
    const r = await fetch(`${BASE}${path}`, { method, headers: { "content-type": "application/json", origin: BASE, cookie: this.cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.getSetCookie?.() ?? [];
    for (const c of sc) {
      const [kv] = c.split(";");
      const [k] = kv.split("=");
      this.cookie = [...this.cookie.split("; ").filter((x) => x && !x.startsWith(k + "=")), kv].join("; ");
    }
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }
  async signIn() {
    const { body } = await this.req("/api/auth/nonce");
    const host = new URL(BASE).host;
    const message = createSiweMessage({ domain: host, address: this.account.address, uri: BASE, version: "1", chainId: cfg.chainId, nonce: body.nonce, statement: "Sign in to AFTERBELL" });
    const signature = await this.account.signMessage({ message });
    return this.req("/api/auth/verify", { message, signature });
  }
  wallet() { return createWalletClient({ chain, account: this.account, transport: http(rpc) }); }
}

const A = new Session(PAYER), B = new Session(OTHER);
const MARKET = { address: "0x9b8537be0fd5cf9b2ad495c5a85130d5bae4769d", size: "10000", thresholdUsdg: process.env.THRESHOLD || "5000" };

// --- access control
check("unauthenticated watch list is rejected", (await A.req("/api/watch")).status === 401);
check("unauthenticated order is rejected", (await A.req("/api/watch/orders", MARKET)).status === 401);
const si = await A.signIn();
check("SIWE sign-in (payer)", si.status === 200, si.body.address);
check("SIWE nonce cannot be replayed", (await (async () => {
  const { body } = await A.req("/api/auth/nonce");
  const message = createSiweMessage({ domain: new URL(BASE).host, address: A.account.address, uri: BASE, version: "1", chainId: cfg.chainId, nonce: body.nonce });
  const signature = await A.account.signMessage({ message });
  await A.req("/api/auth/verify", { message, signature });
  return (await A.req("/api/auth/verify", { message, signature })).status;
})()) === 401);
check("SIWE sign-in (other user)", (await B.signIn()).status === 200);
check("SIWE message for another domain rejected even with a spoofed Host header", await (async () => {
  const { body } = await B.req("/api/auth/nonce");
  const message = createSiweMessage({ domain: "evil.example", address: B.account.address, uri: "https://evil.example", version: "1", chainId: cfg.chainId, nonce: body.nonce });
  const signature = await B.account.signMessage({ message });
  const r = await fetch(`${BASE}/api/auth/verify`, { method: "POST", headers: { "content-type": "application/json", host: "evil.example" }, body: JSON.stringify({ message, signature }) });
  return r.status === 401 || r.status === 503;
})());
const xorigin = await fetch(`${BASE}/api/watch/orders`, { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example", cookie: A.cookie }, body: JSON.stringify(MARKET) });
check("cross-origin POST rejected", xorigin.status === 403);

// --- fund payer with test BELL
const aw = A.wallet();
const bal0 = await pub.readContract({ address: cfg.token, abi: tokenAbi, functionName: "balanceOf", args: [A.account.address] });
if (bal0 < BigInt(cfg.priceBase) * 3n) {
  try {
    const h = await aw.writeContract({ address: cfg.token, abi: tokenAbi, functionName: "claimTestTokens" });
    await pub.waitForTransactionReceipt({ hash: h });
  } catch (e) {
    if (!isLocal || !/FaucetCooldown/.test(String(e))) throw e;
    await pub.request({ method: "evm_increaseTime" as never, params: [86_401] as never });
    await mineIfLocal(1);
    const h = await aw.writeContract({ address: cfg.token, abi: tokenAbi, functionName: "claimTestTokens" });
    await pub.waitForTransactionReceipt({ hash: h });
  }
}
// the second wallet needs gas to pay on-chain
if ((await pub.getBalance({ address: B.account.address })) < 10n ** 16n) {
  const h = await aw.sendTransaction({ to: B.account.address, value: 5n * 10n ** 16n });
  await pub.waitForTransactionReceipt({ hash: h });
}
check("payer holds enough BELL", (await pub.readContract({ address: cfg.token, abi: tokenAbi, functionName: "balanceOf", args: [A.account.address] })) >= BigInt(cfg.priceBase) * 3n);

async function order(s: Session) {
  const r = await s.req("/api/watch/orders", MARKET);
  if (r.status !== 201) throw new Error("order failed: " + JSON.stringify(r.body));
  return r.body as { orderId: Hex; watchId: string; deadline: number; payment: { token: Address; redeemer: Address; amount: string; packageId: string; chainId: number } };
}
async function payPermit(s: Session, o: Awaited<ReturnType<typeof order>>) {
  const w = s.wallet();
  const nonce = await pub.readContract({ address: o.payment.token, abi: tokenAbi, functionName: "nonces", args: [s.account.address] });
  const sig = await w.signTypedData({
    domain: { name: "AFTERBELL", version: "1", chainId: o.payment.chainId, verifyingContract: o.payment.token },
    types: { Permit: [{ name: "owner", type: "address" }, { name: "spender", type: "address" }, { name: "value", type: "uint256" }, { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" }] },
    primaryType: "Permit", message: { owner: s.account.address, spender: o.payment.redeemer, value: BigInt(o.payment.amount), nonce, deadline: BigInt(o.deadline) },
  });
  const { v, r, s: ss } = parseSignature(sig);
  const hash = await w.writeContract({ address: o.payment.redeemer, abi: redeemerAbi, functionName: "redeemWithPermit", args: [o.orderId, BigInt(o.payment.packageId), BigInt(o.payment.amount), BigInt(o.deadline), BigInt(o.deadline), Number(v), r, ss] });
  const rc = await pub.waitForTransactionReceipt({ hash });
  return { hash, rc };
}
async function mineIfLocal(n = 2) {
  if (isLocal) for (let i = 0; i < n; i++) await pub.request({ method: "evm_mine" as never, params: [] as never });
}
async function claimUntil(s: Session, orderId: Hex, txHash: Hex, chainId: number) {
  for (let i = 0; i < 40; i++) {
    const r = await s.req("/api/watch/claim", { orderId, txHash, chainId });
    if (r.status !== 202) return r;
    await new Promise((res) => setTimeout(res, 3000));
  }
  return { status: 408, body: { error: "timeout" } };
}

// --- happy path
const runOrders: string[] = [];
const o1 = await order(A);
runOrders.push(o1.orderId);
check("order created with testnet/local chain, token, amount, recipient", o1.payment.chainId === cfg.chainId && o1.payment.amount === cfg.priceBase, `order ${o1.orderId.slice(0, 12)}…`);
check("other user cannot see/claim payer's order", (await B.req("/api/watch/claim", { orderId: o1.orderId, txHash: "0x" + "11".repeat(32), chainId: cfg.chainId })).status === 404);
const wrongNet = await A.req("/api/watch/claim", { orderId: o1.orderId, txHash: "0x" + "22".repeat(32), chainId: cfg.chainId === 46630 ? 4663 : 46630 });
check("wrong-network claim rejected", wrongNet.status === 400 && /WRONG_NETWORK/.test(wrongNet.body.code ?? wrongNet.body.error), wrongNet.body.error);
const p1 = await payPermit(A, o1);
check("permit payment transaction succeeded", p1.rc.status === "success", p1.hash);
await mineIfLocal();
const c1 = await claimUntil(A, o1.orderId, p1.hash, cfg.chainId);
check("payment verified and watch activated", c1.status === 200 && c1.body.status === "watching" && c1.body.alreadyActive === false, JSON.stringify(c1.body).slice(0, 120));
const c1b = await A.req("/api/watch/claim", { orderId: o1.orderId, txHash: p1.hash, chainId: cfg.chainId });
check("duplicate claim is idempotent (same watch, no second activation)", c1b.status === 200 && c1b.body.alreadyActive === true && c1b.body.watchId === c1.body.watchId);

// --- replayed claim: the paid tx used for another order
const o2 = await order(A);
runOrders.push(o2.orderId);
const replay = await A.req("/api/watch/claim", { orderId: o2.orderId, txHash: p1.hash, chainId: cfg.chainId });
check("replayed tx for a different order rejected", replay.status === 409 || /NO_MATCHING_PAYMENT|REPLAYED/.test(replay.body.code ?? ""), `${replay.status} ${replay.body.code ?? replay.body.error}`);

// --- wrong payer: B pays A's order on-chain
const bw = B.wallet();
await (async () => {
  const h = await aw.writeContract({ address: cfg.token, abi: tokenAbi, functionName: "transfer", args: [B.account.address, BigInt(cfg.priceBase)] });
  await pub.waitForTransactionReceipt({ hash: h });
})();
const pB = await payPermit(B, o2);
await mineIfLocal();
const cB = await A.req("/api/watch/claim", { orderId: o2.orderId, txHash: pB.hash, chainId: cfg.chainId });
check("payment from a different wallet rejected (PAYER_MISMATCH)", cB.status === 400 && cB.body.code === "PAYER_MISMATCH", cB.body.error);
void bw;

// --- reverted payment: wrong amount, forced on-chain with explicit gas
const o3 = await order(A);
runOrders.push(o3.orderId);
const prepared = await aw.prepareTransactionRequest({ to: o3.payment.redeemer, gas: 200_000n, data: encodeFunctionData({ abi: redeemerAbi, functionName: "redeem", args: [o3.orderId, BigInt(o3.payment.packageId), 1n, BigInt(o3.deadline)] }) });
const signed = await aw.signTransaction(prepared);
const revertHash = keccak256(signed);
try { await pub.sendRawTransaction({ serializedTransaction: signed }); } catch { /* node reports the revert but still mines the tx */ }
const rr = await pub.waitForTransactionReceipt({ hash: revertHash });
await mineIfLocal();
const cR = await A.req("/api/watch/claim", { orderId: o3.orderId, txHash: revertHash, chainId: cfg.chainId });
check("reverted payment rejected", rr.status === "reverted" && cR.body.code === "REVERTED", `${rr.status} / ${cR.body.code}`);

// --- expired order (local chain only: advance time past the deadline)
if (isLocal) {
  const o4 = await order(A);
  runOrders.push(o4.orderId);
  // jump past the deadline inside a snapshot so the chain clock is restored afterwards
  const snap = await pub.request({ method: "evm_snapshot" as never, params: [] as never });
  await pub.request({ method: "evm_increaseTime" as never, params: [2000] as never });
  await mineIfLocal(1);
  let reverted = false;
  try { await payPermit(A, o4); } catch { reverted = true; }
  await pub.request({ method: "evm_revert" as never, params: [snap] as never });
  check("payment after order deadline cannot succeed (contract enforces OrderExpired)", reverted);
}

const list = await A.req("/api/watch");
const mine = list.body.watches.filter((w: { order_id: string }) => runOrders.includes(w.order_id));
const active = mine.filter((w: { status: string }) => w.status === "watching");
check("exactly one of this run's orders activated a watch (the paid one)", active.length === 1 && active[0].order_id === o1.orderId && mine.length === runOrders.length, `${active.length} watching of ${mine.length}; others: ${mine.filter((w: { status: string }) => w.status !== "watching").map((w: { status: string }) => w.status).join(",")}`);
check("other user sees none of payer's watches", (await B.req("/api/watch")).body.watches.every((w: { owner_address: string }) => w.owner_address === B.account.address.toLowerCase()));

console.log(JSON.stringify({ pass, fail, watchId: c1.body.watchId, orderId: o1.orderId, paymentTx: p1.hash, chainId: cfg.chainId, network: cfg.networkName }, null, 2));
if (fail) process.exitCode = 1;
