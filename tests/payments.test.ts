import { beforeEach, describe, expect, it } from "vitest";
import { encodeAbiParameters, encodeEventTopics, parseAbi, type Hex, type TransactionReceipt } from "viem";
import { verifyPayment, type OrderForVerification, type PaymentChainReader } from "@/lib/payments/verify";

const TOKEN = "0x5fbdb2315678afecb367f032d93f642f64180aa3";
const REDEEMER = "0xe7f1725e7734ce288f8367e1bb143e90bb3f0512";
const TREASURY = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
const PAYER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const OTHER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const ORDER_ID = ("0x" + "ab".repeat(32)) as Hex;
const TX = ("0x" + "cd".repeat(32)) as Hex;
const evs = parseAbi(["event WatchPaid(bytes32 indexed orderId, address indexed payer, uint256 indexed packageId, uint256 amount, address treasury)", "event Transfer(address indexed from, address indexed to, uint256 value)"]);

const order: OrderForVerification = { id: ORDER_ID, owner: PAYER, chainId: 46630, token: TOKEN, redeemer: REDEEMER, recipient: TREASURY, packageId: 1n, amount: 25n * 10n ** 18n, deadline: 2_000_000_000 };

function receipt(o: { status?: "success" | "reverted"; payer?: string; amount?: bigint; packageId?: bigint; orderId?: Hex; treasury?: string; redeemer?: string; transfer?: boolean; block?: bigint } = {}): TransactionReceipt {
  const payer = o.payer ?? PAYER, amount = o.amount ?? order.amount;
  const logs = [
    { address: o.redeemer ?? REDEEMER, topics: encodeEventTopics({ abi: evs, eventName: "WatchPaid", args: { orderId: o.orderId ?? ORDER_ID, payer: payer as Hex, packageId: o.packageId ?? 1n } }), data: encodeAbiParameters([{ type: "uint256" }, { type: "address" }], [amount, (o.treasury ?? TREASURY) as Hex]) },
  ];
  if (o.transfer !== false) logs.push({ address: TOKEN, topics: encodeEventTopics({ abi: evs, eventName: "Transfer", args: { from: payer as Hex, to: (o.treasury ?? TREASURY) as Hex } }), data: encodeAbiParameters([{ type: "uint256" }], [amount]) });
  return { status: o.status ?? "success", blockNumber: o.block ?? 100n, logs } as unknown as TransactionReceipt;
}

function reader(r: TransactionReceipt | null, opts: { chainId?: number; head?: bigint; ts?: number } = {}): PaymentChainReader {
  return { getChainId: async () => opts.chainId ?? 46630, getTransactionReceipt: async () => r, getBlockNumber: async () => opts.head ?? 105n, getBlockTimestamp: async () => opts.ts ?? 1_900_000_000 };
}

describe("payment verification", () => {
  it("accepts a correct payment", async () => {
    const v = await verifyPayment(order, TX, reader(receipt()), 2);
    expect(v).toMatchObject({ ok: true, code: "OK", confirmations: 6 });
  });
  it.each([
    ["wrong network", reader(receipt(), { chainId: 4663 }), "WRONG_NETWORK"],
    ["tx not found on this chain", reader(null), "NOT_FOUND"],
    ["reverted tx", reader(receipt({ status: "reverted" })), "REVERTED"],
    ["event for another order", reader(receipt({ orderId: ("0x" + "11".repeat(32)) as Hex })), "NO_MATCHING_PAYMENT"],
    ["event from a different contract", reader(receipt({ redeemer: "0x0000000000000000000000000000000000000bad" })), "NO_MATCHING_PAYMENT"],
    ["different payer", reader(receipt({ payer: OTHER })), "PAYER_MISMATCH"],
    ["short amount", reader(receipt({ amount: 1n })), "AMOUNT_MISMATCH"],
    ["wrong package", reader(receipt({ packageId: 2n })), "PACKAGE_MISMATCH"],
    ["wrong recipient", reader(receipt({ treasury: OTHER })), "RECIPIENT_MISMATCH"],
    ["no token transfer", reader(receipt({ transfer: false })), "TRANSFER_MISSING"],
    ["too few confirmations", reader(receipt(), { head: 100n }), "PENDING_CONFIRMATIONS"],
    ["after the order deadline", reader(receipt(), { ts: 2_000_000_001 }), "EXPIRED"],
  ])("rejects %s", async (_n, r, code) => {
    const v = await verifyPayment(order, TX, r, 2);
    expect(v.ok).toBe(false);
    expect(v.code).toBe(code);
  });
  it("rejects malformed hashes before any RPC call", async () => {
    expect((await verifyPayment(order, "0x1234", reader(receipt()), 2)).code).toBe("BAD_TX_HASH");
  });
  it("marks only transient failures as retryable", async () => {
    expect((await verifyPayment(order, TX, reader(receipt(), { head: 100n }), 2)).retryable).toBe(true);
    expect((await verifyPayment(order, TX, reader(receipt({ status: "reverted" })), 2)).retryable).toBe(false);
  });
});

describe("activation is exactly-once and owner-bound", () => {
  beforeEach(async () => {
    process.env.PAYMENT_NETWORK = "robinhood-testnet";
    process.env.AFTERBELL_TOKEN_ADDRESS = TOKEN;
    process.env.WATCH_REDEEMER_ADDRESS = REDEEMER;
    process.env.WATCH_TREASURY_ADDRESS = TREASURY;
    process.env.WATCH_PACKAGE_PRICE = "25";
    const { openDb, setDb } = await import("@/server/db");
    setDb(openDb(":memory:"));
  });
  async function seedOrder(owner = PAYER) {
    const { createOrder } = await import("@/server/watches");
    const cfg = { market: { pair: "0x9b8537be0fd5cf9b2ad495c5a85130d5bae4769d", traded: { address: "0x4d3f37a965b21ab4122e92dd41d2693e742c883b", symbol: "RIPE", decimals: 18 }, stock: { address: "0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec", symbol: "NVDA" }, quote: { address: "0x5fc5360d0400a0fd4f2af552add042d716f1d168", symbol: "USDG", decimals: 6 } }, inputAddress: "0x9b85", size: "10000", sizeBase: "1", thresholdUsdg: "800", thresholdBase: "800000000", route: { id: "r", label: "r", legs: [] }, routeLabel: "r", quoteAtSetup: { block: 1, usdgOut: "1" } };
    return createOrder(owner, cfg, Math.floor(Date.now() / 1000));
  }
  it("activates once; a retry returns the same watch", async () => {
    const { claimPayment } = await import("@/server/watches");
    const { db } = await import("@/server/db");
    const o = await seedOrder();
    const r = reader(receipt({ orderId: o.orderId as Hex }), { ts: Math.floor(Date.now() / 1000) });
    const first = await claimPayment(PAYER, o.orderId, TX, 46630, r);
    const second = await claimPayment(PAYER, o.orderId, TX, 46630, r);
    expect(first.alreadyActive).toBe(false);
    expect(second).toMatchObject({ alreadyActive: true, watchId: first.watchId });
    expect((db().prepare("SELECT COUNT(*) n FROM payments").get() as { n: number }).n).toBe(1);
    expect((db().prepare("SELECT COUNT(*) n FROM jobs").get() as { n: number }).n).toBe(1);
    const w = db().prepare("SELECT status, expires_at - starts_at AS dur FROM watches WHERE id=?").get(first.watchId) as { status: string; dur: number };
    expect(w).toEqual({ status: "watching", dur: 7 * 86400 });
  });
  it("rejects a tx hash replayed against another order", async () => {
    const { claimPayment } = await import("@/server/watches");
    const o1 = await seedOrder(), o2 = await seedOrder();
    await claimPayment(PAYER, o1.orderId, TX, 46630, reader(receipt({ orderId: o1.orderId as Hex }), { ts: Math.floor(Date.now() / 1000) }));
    await expect(claimPayment(PAYER, o2.orderId, TX, 46630, reader(receipt({ orderId: o1.orderId as Hex })))).rejects.toMatchObject({ code: "REPLAYED_TX" });
  });
  it("hides orders from other accounts", async () => {
    const { claimPayment, listForOwner } = await import("@/server/watches");
    const o = await seedOrder(PAYER);
    await expect(claimPayment(OTHER, o.orderId, TX, 46630, reader(receipt()))).rejects.toMatchObject({ code: "ORDER_NOT_FOUND" });
    expect(listForOwner(OTHER).watches).toHaveLength(0);
    expect(listForOwner(PAYER).watches).toHaveLength(1);
  });
  it("rejects a wallet on the wrong network before verifying", async () => {
    const { claimPayment } = await import("@/server/watches");
    const o = await seedOrder();
    await expect(claimPayment(PAYER, o.orderId, TX, 4663, reader(receipt()))).rejects.toMatchObject({ code: "WRONG_NETWORK" });
  });
  it("leaves the watch payment-pending when verification fails", async () => {
    const { claimPayment } = await import("@/server/watches");
    const { db } = await import("@/server/db");
    const o = await seedOrder();
    await expect(claimPayment(PAYER, o.orderId, TX, 46630, reader(receipt({ orderId: o.orderId as Hex, status: "reverted" })))).rejects.toMatchObject({ code: "REVERTED" });
    expect((db().prepare("SELECT status FROM watches WHERE order_id=?").get(o.orderId) as { status: string }).status).toBe("payment-pending");
  });
});
