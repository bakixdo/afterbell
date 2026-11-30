/**
 * Server-side verification of a watch payment. Trusts nothing from the client
 * except the tx hash; everything else comes from the configured payment chain.
 */
import { createPublicClient, decodeEventLog, getAddress, http, parseAbi, type Hex, type TransactionReceipt } from "viem";

export const redeemerEvents = parseAbi([
  "event WatchPaid(bytes32 indexed orderId, address indexed payer, uint256 indexed packageId, uint256 amount, address treasury)",
]);
const transferEvent = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"]);

export interface PaymentChainReader {
  getChainId(): Promise<number>;
  getTransactionReceipt(hash: Hex): Promise<TransactionReceipt | null>;
  getBlockNumber(): Promise<bigint>;
  getBlockTimestamp(n: bigint): Promise<number>;
}

export function rpcReader(rpcUrl: string): PaymentChainReader {
  const c = createPublicClient({ transport: http(rpcUrl, { retryCount: 3, timeout: 20_000 }) });
  return {
    getChainId: () => c.getChainId(),
    getTransactionReceipt: async (hash) => {
      try {
        return await c.getTransactionReceipt({ hash });
      } catch (e) {
        if (/could not be found|not found/i.test(String((e as Error).message))) return null;
        throw e;
      }
    },
    getBlockNumber: () => c.getBlockNumber(),
    getBlockTimestamp: async (n) => Number((await c.getBlock({ blockNumber: n })).timestamp),
  };
}

export interface OrderForVerification {
  id: Hex; // bytes32
  owner: string;
  chainId: number;
  token: string;
  redeemer: string;
  recipient: string;
  packageId: bigint;
  amount: bigint;
  deadline: number;
}

export type VerifyCode =
  | "OK"
  | "BAD_TX_HASH"
  | "WRONG_NETWORK"
  | "NOT_FOUND"
  | "REVERTED"
  | "NO_MATCHING_PAYMENT"
  | "PAYER_MISMATCH"
  | "AMOUNT_MISMATCH"
  | "PACKAGE_MISMATCH"
  | "RECIPIENT_MISMATCH"
  | "TRANSFER_MISSING"
  | "PENDING_CONFIRMATIONS"
  | "EXPIRED";

export interface VerifyResult {
  ok: boolean;
  code: VerifyCode;
  detail: string;
  retryable: boolean;
  payer?: string;
  blockNumber?: number;
  blockTimestamp?: number;
  confirmations?: number;
}

const fail = (code: VerifyCode, detail: string, retryable = false): VerifyResult => ({ ok: false, code, detail, retryable });

export async function verifyPayment(order: OrderForVerification, txHash: string, reader: PaymentChainReader, requiredConfirmations: number): Promise<VerifyResult> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) return fail("BAD_TX_HASH", "Transaction hash must be 0x followed by 64 hex characters.");
  const chainId = await reader.getChainId();
  if (chainId !== order.chainId) return fail("WRONG_NETWORK", `Payment RPC is chain ${chainId}; the order requires chain ${order.chainId}.`);
  const receipt = await reader.getTransactionReceipt(txHash as Hex);
  if (!receipt) return fail("NOT_FOUND", `Transaction not found on chain ${order.chainId}. If you paid on another network, it does not count.`, true);
  if (receipt.status !== "success") return fail("REVERTED", "The transaction reverted; no payment was made.");
  const redeemer = order.redeemer.toLowerCase();
  let paid: { payer: string; packageId: bigint; amount: bigint; treasury: string } | null = null;
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== redeemer) continue;
    try {
      const ev = decodeEventLog({ abi: redeemerEvents, data: log.data, topics: log.topics });
      if (ev.eventName === "WatchPaid" && ev.args.orderId.toLowerCase() === order.id.toLowerCase()) {
        paid = { payer: ev.args.payer, packageId: ev.args.packageId, amount: ev.args.amount, treasury: ev.args.treasury };
        break;
      }
    } catch {
      /* not our event */
    }
  }
  if (!paid) return fail("NO_MATCHING_PAYMENT", "No WatchPaid event for this order from the configured redeemer contract.");
  if (paid.payer.toLowerCase() !== order.owner.toLowerCase()) return fail("PAYER_MISMATCH", `Paid by ${getAddress(paid.payer)}, but the order belongs to ${getAddress(order.owner)}.`);
  if (paid.packageId !== order.packageId) return fail("PACKAGE_MISMATCH", `Package ${paid.packageId} paid; order is for package ${order.packageId}.`);
  if (paid.amount !== order.amount) return fail("AMOUNT_MISMATCH", `Paid ${paid.amount} base units; order requires ${order.amount}.`);
  if (paid.treasury.toLowerCase() !== order.recipient.toLowerCase()) return fail("RECIPIENT_MISMATCH", `Funds went to ${paid.treasury}; expected ${order.recipient}.`);
  const transferOk = receipt.logs.some((log) => {
    if (log.address.toLowerCase() !== order.token.toLowerCase()) return false;
    try {
      const ev = decodeEventLog({ abi: transferEvent, data: log.data, topics: log.topics });
      return ev.args.from.toLowerCase() === order.owner.toLowerCase() && ev.args.to.toLowerCase() === order.recipient.toLowerCase() && ev.args.value === order.amount;
    } catch {
      return false;
    }
  });
  if (!transferOk) return fail("TRANSFER_MISSING", "No matching AFTERBELL token transfer from the payer to the treasury in this transaction.");
  const head = await reader.getBlockNumber();
  const confirmations = Number(head - receipt.blockNumber + 1n);
  const ts = await reader.getBlockTimestamp(receipt.blockNumber);
  if (ts > order.deadline) return fail("EXPIRED", "Payment landed after the order deadline.");
  if (confirmations < requiredConfirmations) return { ...fail("PENDING_CONFIRMATIONS", `${confirmations}/${requiredConfirmations} confirmations.`, true), confirmations };
  return { ok: true, code: "OK", detail: "Payment verified.", retryable: false, payer: getAddress(paid.payer), blockNumber: Number(receipt.blockNumber), blockTimestamp: ts, confirmations };
}
