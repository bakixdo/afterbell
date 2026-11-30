import { latestBlockNumber, blockTimestamp } from "@/lib/chain/rpc";
import { ANALYSIS_NETWORK } from "@/lib/config/networks";
import { paymentConfig } from "@/lib/payments/config";
import { replayIndex } from "./replays";
import { db, nowSec } from "./db";
import { analysisRpcUrl } from "@/lib/config/networks";
import { redact } from "@/lib/redact";

let cache: { at: number; v: Awaited<ReturnType<typeof compute>> } | null = null;

async function compute() {
  const t0 = Date.now();
  let rpc: { ok: boolean; block?: number; ageSec?: number; latencyMs?: number; error?: string; endpoint: string };
  const endpoint = (() => { try { return new URL(analysisRpcUrl()).host; } catch { return "rpc"; } })();
  try {
    const b = await latestBlockNumber();
    const ts = await blockTimestamp(b);
    rpc = { ok: true, block: b, ageSec: nowSec() - ts, latencyMs: Date.now() - t0, endpoint };
  } catch (e) {
    rpc = { ok: false, error: redact(e, 120), endpoint };
  }
  let rhj: { ok: boolean; status?: number } = { ok: false };
  try {
    const r = await fetch("https://api.robinhood.com/rhj/assets", { method: "GET", signal: AbortSignal.timeout(5000) });
    rhj = { ok: r.ok, status: r.status };
  } catch {
    rhj = { ok: false };
  }
  const hb = db().prepare("SELECT worker_id, beat_at, pid FROM worker_heartbeats ORDER BY beat_at DESC LIMIT 1").get() as { worker_id: string; beat_at: number; pid: number } | undefined;
  const pc = paymentConfig();
  return {
    analysisNetwork: { chainId: ANALYSIS_NETWORK.chainId, name: ANALYSIS_NETWORK.name, explorer: ANALYSIS_NETWORK.explorer },
    rpc, rhj,
    worker: hb ? { alive: nowSec() - hb.beat_at < 30, lastBeatSecAgo: nowSec() - hb.beat_at, pid: hb.pid } : { alive: false, lastBeatSecAgo: null, pid: null },
    payment: pc.public,
    replays: replayIndex(),
    delivery: {
      inApp: { configured: true },
      webhook: { configured: !!process.env.ALERT_WEBHOOK_URL, note: process.env.ALERT_WEBHOOK_URL ? "POSTs alert JSON to the configured URL" : "Set ALERT_WEBHOOK_URL to enable" },
      email: { configured: false, note: "Not implemented in this build" },
    },
    checkedAt: new Date().toISOString(),
  };
}

export async function integrationStatus() {
  if (cache && Date.now() - cache.at < 20_000) return cache.v;
  const v = await compute();
  cache = { at: Date.now(), v };
  return v;
}
