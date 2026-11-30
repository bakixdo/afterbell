/**
 * Seven-day position watch: orders, payment activation (idempotent), scheduled
 * deterministic checks, deduplicated alerts and escalation to a specialist run.
 */
import { randomBytes } from "node:crypto";
import { getAddress, parseUnits, type Address, type Hex } from "viem";
import { db, newId, nowIso, nowSec } from "./db";
import { paymentConfig } from "@/lib/payments/config";
import { rpcReader, verifyPayment, type PaymentChainReader, type VerifyResult } from "@/lib/payments/verify";
import { latestBlockNumber, blockTimestamp } from "@/lib/chain/rpc";
import { runPair } from "@/lib/agents/specialists";
import { candidateRoutes, quoteRoute, type RouteSpec } from "@/lib/venues/exit";
import { formatUnitsFixed } from "@/lib/math/units";
import { createRun } from "./runs";
import { redact } from "@/lib/redact";
import { hermesStatus } from "./hermes";

export interface WatchConfig {
  market: { pair: string; traded: { address: string; symbol: string; decimals: number }; stock: { address: string; symbol: string }; quote: { address: string; symbol: string; decimals: number } };
  inputAddress: string;
  size: string; // decimal as entered
  sizeBase: string;
  thresholdUsdg: string; // decimal
  thresholdBase: string; // USDG base units
  route: RouteSpec;
  routeLabel: string;
  quoteAtSetup: { block: number; usdgOut: string };
}

export class WatchError extends Error {
  constructor(public code: string, msg: string, public status = 400) {
    super(msg);
  }
}

/** Prepare a watch: resolve the market, pick the best supported route, quote it. No payment yet. */
export async function prepareWatch(input: { address: string; size: string; thresholdUsdg: string }): Promise<WatchConfig> {
  if (!/^\d{1,18}(\.\d{1,6})?$/.test(input.thresholdUsdg) || Number(input.thresholdUsdg) <= 0) throw new WatchError("BAD_THRESHOLD", "Threshold must be a positive USDG amount with at most 6 decimals.");
  const block = BigInt((await latestBlockNumber()) - 2);
  const p = await runPair({ address: input.address, size: input.size }, block);
  if (!p.data) throw new WatchError("UNSUPPORTED", p.reason ?? "Unsupported market.");
  const pair = p.data;
  const routes = await candidateRoutes(pair.traded.address as Address, pair.stock.address as Address, pair.pair as Address, block);
  const quotes = [];
  for (const r of routes) quotes.push(await quoteRoute(r, BigInt(pair.sizeBase), block));
  const best = quotes.filter((q) => q.ok).sort((a, b) => (b.amountOut > a.amountOut ? 1 : -1))[0];
  if (!best) throw new WatchError("NO_ROUTE", "No supported USDG route quotes for this position right now.");
  return {
    market: { pair: pair.pair, traded: { address: pair.traded.address, symbol: pair.traded.symbol, decimals: pair.traded.decimals }, stock: { address: pair.stock.address, symbol: pair.stock.symbol }, quote: { address: pair.quote.address, symbol: pair.quote.symbol, decimals: pair.quote.decimals } },
    inputAddress: input.address, size: input.size, sizeBase: pair.sizeBase,
    thresholdUsdg: input.thresholdUsdg, thresholdBase: parseUnits(input.thresholdUsdg, 6).toString(),
    route: best.route, routeLabel: best.route.label, quoteAtSetup: { block: Number(block), usdgOut: best.amountOut.toString() },
  };
}

/** Deadline in the payment chain's own clock (the contract enforces it with block.timestamp). */
async function paymentChainNow(rpcUrl: string): Promise<number> {
  try {
    const r = rpcReader(rpcUrl);
    return Math.max(nowSec(), await r.getBlockTimestamp(await r.getBlockNumber()));
  } catch {
    return nowSec();
  }
}

export async function createOrder(owner: string, cfg: WatchConfig, chainNow?: number, payer?: string) {
  const pc = paymentConfig();
  if (!pc.configured) throw new WatchError("PAYMENT_NOT_CONFIGURED", `Watch payments are not configured: missing ${pc.missing.join(", ")}.`, 503);
  const orderId = ("0x" + randomBytes(32).toString("hex")) as Hex;
  const deadline = (chainNow ?? (await paymentChainNow(pc.rpcUrl))) + pc.orderTtlSec;
  const watchId = newId("w", 9);
  const d = db();
  d.transaction(() => {
    d.prepare("INSERT INTO orders(id, owner_address, payer_address, package_id, amount, token_address, redeemer_address, recipient_address, chain_id, deadline, status, watch_config_json, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)").run(
      orderId, owner.toLowerCase(), (payer ?? owner).toLowerCase(), Number(pc.packageId), pc.priceBase.toString(), pc.token!, pc.redeemer!, pc.treasury!, pc.network.chainId, deadline, "pending", JSON.stringify(cfg), nowIso(),
    );
    d.prepare("INSERT INTO watches(id, order_id, owner_address, status, config_json, cadence_sec, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)").run(watchId, orderId, owner.toLowerCase(), "payment-pending", JSON.stringify(cfg), pc.cadenceSec, nowIso(), nowIso());
  })();
  return {
    orderId, watchId, deadline,
    payment: { payer: (payer ?? owner).toLowerCase(), chainId: pc.network.chainId, network: pc.network.name, isTestnet: pc.network.isTestnet, token: pc.token, tokenSymbol: pc.tokenMeta.symbol, tokenDecimals: pc.tokenMeta.decimals, permitName: pc.tokenMeta.permitName, permitVersion: pc.tokenMeta.permitVersion, redeemer: pc.redeemer, recipient: pc.treasury, packageId: pc.packageId.toString(), amount: pc.priceBase.toString(), amountDisplay: pc.priceDecimal, deadline },
  };
}

interface OrderRow { id: string; owner_address: string; payer_address: string | null; package_id: number; amount: string; token_address: string; redeemer_address: string; recipient_address: string; chain_id: number; deadline: number; status: string; watch_config_json: string }

function logAttempt(orderId: string | null, tx: string | null, owner: string, outcome: string, detail: string) {
  db().prepare("INSERT INTO payment_attempts(order_id, tx_hash, owner_address, outcome, detail, at) VALUES (?,?,?,?,?,?)").run(orderId, tx, owner, outcome, detail.slice(0, 300), nowIso());
}

/**
 * Verify a payment claim and activate the watch exactly once.
 * Safe to retry: the same (order, tx) returns the already-active watch.
 */
export async function claimPayment(owner: string, orderId: string, txHash: string, claimedChainId: number | null, reader?: PaymentChainReader): Promise<{ watchId: string; status: string; alreadyActive: boolean; verify: VerifyResult }> {
  const pc = paymentConfig();
  const o = db().prepare("SELECT * FROM orders WHERE id=?").get(orderId) as OrderRow | undefined;
  if (!o || o.owner_address !== owner.toLowerCase()) throw new WatchError("ORDER_NOT_FOUND", "Order not found for this account.", 404);
  const tx = txHash.toLowerCase();
  if (claimedChainId !== null && claimedChainId !== o.chain_id) {
    logAttempt(orderId, tx, owner, "WRONG_NETWORK", `claimed chain ${claimedChainId}`);
    throw new WatchError("WRONG_NETWORK", `This order must be paid on chain ${o.chain_id} (${pc.network.name}); your wallet reported chain ${claimedChainId}.`);
  }
  const existing = db().prepare("SELECT * FROM payments WHERE order_id=?").get(orderId) as { tx_hash: string } | undefined;
  if (existing) {
    const w = db().prepare("SELECT id, status FROM watches WHERE order_id=?").get(orderId) as { id: string; status: string };
    if (existing.tx_hash === tx) return { watchId: w.id, status: w.status, alreadyActive: true, verify: { ok: true, code: "OK", detail: "Already verified.", retryable: false } };
    logAttempt(orderId, tx, owner, "ALREADY_PAID", "different tx");
    throw new WatchError("ALREADY_PAID", "This order was already paid by a different transaction.", 409);
  }
  const reused = db().prepare("SELECT order_id FROM payments WHERE tx_hash=? AND chain_id=?").get(tx, o.chain_id) as { order_id: string } | undefined;
  if (reused) {
    logAttempt(orderId, tx, owner, "REPLAYED_TX", `tx already used for ${reused.order_id}`);
    throw new WatchError("REPLAYED_TX", "That transaction already paid for a different order.", 409);
  }
  const v = await verifyPayment(
    { id: o.id as Hex, owner: o.payer_address ?? o.owner_address, chainId: o.chain_id, token: o.token_address, redeemer: o.redeemer_address, recipient: o.recipient_address, packageId: BigInt(o.package_id), amount: BigInt(o.amount), deadline: o.deadline },
    tx, reader ?? rpcReader(pc.rpcUrl), pc.confirmations,
  );
  logAttempt(orderId, tx, owner, v.code, v.detail);
  if (!v.ok) {
    if (v.code === "EXPIRED" || (nowSec() > o.deadline + 3600 && v.code === "NOT_FOUND")) db().prepare("UPDATE orders SET status='expired' WHERE id=? AND status='pending'").run(orderId);
    throw new WatchError(v.code, v.detail, v.retryable ? 202 : 400);
  }
  const now = nowSec();
  const days = pc.watchDays;
  const d = db();
  let watchId = "";
  try {
  d.transaction(() => {
    d.prepare("INSERT INTO payments(tx_hash, chain_id, order_id, payer, amount, block_number, block_timestamp, confirmations, verified_at) VALUES (?,?,?,?,?,?,?,?,?)").run(tx, o.chain_id, orderId, v.payer!.toLowerCase(), o.amount, v.blockNumber!, v.blockTimestamp!, v.confirmations!, nowIso());
    d.prepare("UPDATE orders SET status='paid' WHERE id=?").run(orderId);
    const w = d.prepare("SELECT id FROM watches WHERE order_id=?").get(orderId) as { id: string };
    watchId = w.id;
    d.prepare("UPDATE watches SET status='watching', starts_at=?, expires_at=?, next_check_at=?, updated_at=? WHERE id=? AND status='payment-pending'").run(now, now + days * 86400, now, nowIso(), watchId);
    enqueueCheck(watchId, now);
  })();
  } catch (e) {
    // A concurrent claim for the same order/tx won the race: answer idempotently.
    if (!/UNIQUE|PRIMARY KEY/i.test(String((e as Error).message))) throw e;
    const p = d.prepare("SELECT tx_hash FROM payments WHERE order_id=?").get(orderId) as { tx_hash: string } | undefined;
    const w = d.prepare("SELECT id, status FROM watches WHERE order_id=?").get(orderId) as { id: string; status: string };
    if (p?.tx_hash === tx) return { watchId: w.id, status: w.status, alreadyActive: true, verify: v };
    throw new WatchError("REPLAYED_TX", "That transaction already paid for a different order.", 409);
  }
  return { watchId, status: "watching", alreadyActive: false, verify: v };
}

export function enqueueCheck(watchId: string, at: number) {
  db().prepare("INSERT OR IGNORE INTO jobs(id, kind, payload_json, run_at, status, dedupe_key, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)").run(newId("job", 8), "watch.check", JSON.stringify({ watchId, at }), at, "queued", `watch:${watchId}:${at}`, nowIso(), nowIso());
}

export function setPaused(owner: string, watchId: string, paused: boolean) {
  const w = db().prepare("SELECT * FROM watches WHERE id=? AND owner_address=?").get(watchId, owner.toLowerCase()) as { status: string; expires_at: number } | undefined;
  if (!w) throw new WatchError("NOT_FOUND", "Watch not found.", 404);
  if (paused && w.status === "watching") db().prepare("UPDATE watches SET status='paused', updated_at=? WHERE id=?").run(nowIso(), watchId);
  else if (!paused && w.status === "paused") {
    if (w.expires_at <= nowSec()) throw new WatchError("EXPIRED", "This watch has expired.");
    db().transaction(() => {
      db().prepare("UPDATE watches SET status='watching', next_check_at=?, updated_at=? WHERE id=?").run(nowSec(), nowIso(), watchId);
      enqueueCheck(watchId, nowSec());
    })();
  } else throw new WatchError("BAD_STATE", `Cannot ${paused ? "pause" : "resume"} a watch that is ${w.status}.`, 409);
}

interface WatchRow { id: string; order_id: string; owner_address: string; status: string; config_json: string; cadence_sec: number; starts_at: number | null; expires_at: number | null; next_check_at: number | null; last_check_at: number | null; last_state_json: string | null }
interface WatchState { side: "above" | "below" | "unknown" | "unavailable"; episode: number; lastUsdg: string | null; lastBlock: number | null }

/** One deterministic check. Returns what happened; schedules the next check atomically. */
export async function performCheck(watchId: string, scheduledAt?: number): Promise<{ status: string; alertId?: string; runId?: string }> {
  const w = db().prepare("SELECT * FROM watches WHERE id=?").get(watchId) as WatchRow | undefined;
  if (!w) return { status: "missing" };
  // A re-delivered job (e.g. after a crash post-commit) must not start a second check chain.
  if (scheduledAt !== undefined && w.next_check_at !== scheduledAt) return { status: "stale-job" };
  const now = nowSec();
  if (w.status !== "watching") return { status: `skipped-${w.status}` };
  if (w.expires_at && now >= w.expires_at) {
    db().prepare("UPDATE watches SET status='expired', updated_at=? WHERE id=?").run(nowIso(), watchId);
    return { status: "expired" };
  }
  const cfg = JSON.parse(w.config_json) as WatchConfig;
  const state: WatchState = w.last_state_json ? JSON.parse(w.last_state_json) : { side: "unknown", episode: 0, lastUsdg: null, lastBlock: null };
  let block = 0, out: bigint | null = null, err: string | null = null, blockTs = 0;
  try {
    block = (await latestBlockNumber()) - 2;
    blockTs = await blockTimestamp(block);
    const route: RouteSpec = { ...cfg.route, legs: cfg.route.legs.map((l) => ({ ...l, pool: getAddress(l.pool), tokenIn: getAddress(l.tokenIn), tokenOut: getAddress(l.tokenOut) })) };
    const q = await quoteRoute(route, BigInt(cfg.sizeBase), BigInt(block));
    if (q.ok) out = q.amountOut;
    else err = q.error ?? "route failed";
  } catch (e) {
    err = redact(e, 200);
  }
  const threshold = BigInt(cfg.thresholdBase);
  const side: WatchState["side"] = out === null ? "unavailable" : out < threshold ? "below" : "above";
  const crossed = (side === "below" || side === "unavailable") && state.side !== side;
  const next: WatchState = { side, episode: crossed ? state.episode + 1 : state.episode, lastUsdg: out?.toString() ?? state.lastUsdg, lastBlock: block || state.lastBlock };
  let alertId: string | undefined;
  let runId: string | undefined;
  const d = db();
  d.transaction(() => {
    d.prepare("INSERT INTO watch_checks(watch_id, at, block, usdg_out, status, detail) VALUES (?,?,?,?,?,?)").run(watchId, now, block || null, out?.toString() ?? null, side, err);
    if (crossed) {
      const dedupe = `${watchId}:${side}:${next.episode}`;
      alertId = newId("al", 8);
      const title = side === "below"
        ? `Estimated exit fell below ${cfg.thresholdUsdg} USDG`
        : "Exit route stopped quoting";
      const body = {
        reason: side === "below"
          ? `Selling ${cfg.size} ${cfg.market.traded.symbol} via ${cfg.routeLabel} now returns ${formatUnitsFixed(out!, 6, 2)} USDG, below your ${cfg.thresholdUsdg} USDG floor.`
          : `The watched route returned no quote: ${err}`,
        evidence: { chainId: 4663, block, blockTimestamp: blockTs, route: cfg.route.legs.map((l) => `${l.venue}:${l.pool}`), usdgOut: out?.toString() ?? null, thresholdBase: cfg.thresholdBase },
        quoteFreshness: { block, blockTimestamp: blockTs, checkedAt: now, ageSec: now - blockTs },
        previousUsdg: state.lastUsdg,
      };
      const ins = d.prepare("INSERT OR IGNORE INTO alerts(id, watch_id, owner_address, dedupe_key, kind, title, body_json, created_at) VALUES (?,?,?,?,?,?,?,?)").run(alertId, watchId, w.owner_address, dedupe, side === "below" ? "threshold" : "route-unavailable", title, JSON.stringify(body), nowIso());
      if (ins.changes === 0) alertId = undefined; // duplicate event — already alerted
    }
    const nextAt = now + w.cadence_sec;
    const expired = w.expires_at !== null && nextAt >= w.expires_at;
    d.prepare("UPDATE watches SET last_check_at=?, last_state_json=?, next_check_at=?, status=?, updated_at=? WHERE id=?").run(now, JSON.stringify(next), expired ? null : nextAt, expired ? "expired" : "watching", nowIso(), watchId);
    if (!expired) enqueueCheck(watchId, nextAt);
  })();
  if (alertId) {
    // escalate: run the specialists on the crossing (Hermes if available)
    const mode = hermesStatus().available ? "hermes" : "deterministic";
    runId = createRun({ address: cfg.market.pair, size: cfg.size }, { mode, isPublic: false, owner: w.owner_address, kind: "watch-investigation" });
    db().prepare("UPDATE alerts SET run_id=? WHERE id=?").run(runId, alertId);
    await deliverWebhook(alertId);
  }
  return { status: side, alertId, runId };
}

async function deliverWebhook(alertId: string) {
  const url = process.env.ALERT_WEBHOOK_URL;
  if (!url) return;
  try {
    await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ alertId, app: "afterbell" }), signal: AbortSignal.timeout(5000) });
  } catch {
    /* best effort; the in-app inbox is the source of truth */
  }
}

export function listForOwner(owner: string) {
  const o = owner.toLowerCase();
  const watches = (db().prepare("SELECT w.*, p.tx_hash, p.block_number, p.confirmations, p.verified_at, o.amount, o.chain_id, o.deadline, o.status order_status, o.token_address, o.redeemer_address, o.recipient_address FROM watches w JOIN orders o ON o.id=w.order_id LEFT JOIN payments p ON p.order_id=w.order_id WHERE w.owner_address=? ORDER BY w.created_at DESC").all(o) as Record<string, unknown>[]).map((w) => ({
    ...w, config: JSON.parse(w.config_json as string), lastState: w.last_state_json ? JSON.parse(w.last_state_json as string) : null, config_json: undefined, last_state_json: undefined,
    checks: db().prepare("SELECT at, block, usdg_out, status, detail FROM watch_checks WHERE watch_id=? ORDER BY at DESC LIMIT 12").all(w.id as string),
  }));
  const alerts = (db().prepare("SELECT * FROM alerts WHERE owner_address=? ORDER BY created_at DESC LIMIT 100").all(o) as Record<string, unknown>[]).map((a) => ({ ...a, body: JSON.parse(a.body_json as string), body_json: undefined }));
  return { watches, alerts };
}

export function markAlertRead(owner: string, alertId: string) {
  db().prepare("UPDATE alerts SET read_at=COALESCE(read_at, ?) WHERE id=? AND owner_address=?").run(nowIso(), alertId, owner.toLowerCase());
}

/* ---------------- durable job queue ---------------- */

export interface Job { id: string; kind: string; payload_json: string; attempts: number; max_attempts: number }

export function claimJob(workerId: string, leaseSec = 120): Job | null {
  const now = nowSec();
  const row = db().prepare(
    `UPDATE jobs SET status='running', locked_by=?, locked_until=?, attempts=attempts+1, updated_at=?
     WHERE id = (SELECT id FROM jobs WHERE (status='queued' AND run_at<=?) OR (status='running' AND locked_until<?) ORDER BY run_at LIMIT 1)
     RETURNING id, kind, payload_json, attempts, max_attempts`,
  ).get(workerId, now + leaseSec, nowIso(), now, now) as Job | undefined;
  return row ?? null;
}

export function finishJob(id: string, ok: boolean, err?: string, attempts = 0, max = 5) {
  if (ok) db().prepare("UPDATE jobs SET status='done', locked_by=NULL, locked_until=NULL, updated_at=? WHERE id=?").run(nowIso(), id);
  else if (attempts >= max) db().prepare("UPDATE jobs SET status='failed', last_error=?, updated_at=? WHERE id=?").run(err ?? null, nowIso(), id);
  else db().prepare("UPDATE jobs SET status='queued', locked_by=NULL, locked_until=NULL, run_at=?, last_error=?, updated_at=? WHERE id=?").run(nowSec() + 15 * attempts, err ?? null, nowIso(), id);
}
