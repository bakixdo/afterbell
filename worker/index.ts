/**
 * AFTERBELL worker: durable scheduler for watch checks and queued specialist
 * runs. State lives in SQLite, so a restart resumes exactly where it stopped
 * (expired leases are re-claimed; stale re-deliveries are no-ops).
 *   npm run worker
 */
import "../scripts/load-env";
import { randomBytes } from "node:crypto";
import { db, nowSec, nowIso } from "@/server/db";
import { claimJob, finishJob, performCheck } from "@/server/watches";
import { executeRun } from "@/server/orchestrator";

const workerId = `wk_${randomBytes(4).toString("hex")}`;
const POLL_MS = Number(process.env.WORKER_POLL_MS || 2000);
let stopping = false;

function beat() {
  db().prepare("INSERT INTO worker_heartbeats(worker_id, started_at, beat_at, pid) VALUES (?,?,?,?) ON CONFLICT(worker_id) DO UPDATE SET beat_at=excluded.beat_at").run(workerId, nowIso(), nowSec(), process.pid);
}

async function expireSweep() {
  db().prepare("UPDATE watches SET status='expired', updated_at=? WHERE status IN ('watching','paused') AND expires_at IS NOT NULL AND expires_at<=?").run(nowIso(), nowSec());
  db().prepare("UPDATE orders SET status='expired' WHERE status='pending' AND deadline < ?").run(nowSec() - 3600);
}

async function runQueuedRuns() {
  // Investigation runs created by alerts (and live runs orphaned by a web restart).
  const r = db().prepare("SELECT id FROM runs WHERE status='queued' AND (kind='watch-investigation' OR created_at < ?) ORDER BY created_at LIMIT 1").get(new Date(Date.now() - 60_000).toISOString()) as { id: string } | undefined;
  if (r) {
    console.log(`[worker] executing queued run ${r.id}`);
    await executeRun(r.id).catch((e) => console.error("[worker] run failed", r.id, e));
  }
  // Runs left 'running' by a crashed process are marked failed (no silent hangs).
  db().prepare("UPDATE runs SET status='failed', error='Interrupted by a process restart', finished_at=? WHERE status='running' AND started_at < ?").run(nowIso(), new Date(Date.now() - Number(process.env.STALE_RUN_MIN || 90) * 60_000).toISOString());
}

async function loop() {
  console.log(`[worker] ${workerId} pid ${process.pid} db ${process.env.AFTERBELL_DB_PATH || "var/afterbell.db"}`);
  while (!stopping) {
    try {
      beat();
      await expireSweep();
      let job = claimJob(workerId);
      while (job && !stopping) {
        const payload = JSON.parse(job.payload_json) as { watchId: string; at?: number };
        try {
          const r = await performCheck(payload.watchId, payload.at);
          console.log(`[worker] check ${payload.watchId} → ${r.status}${r.alertId ? ` alert ${r.alertId} run ${r.runId}` : ""}`);
          finishJob(job.id, true);
        } catch (e) {
          console.error("[worker] job error", job.id, e);
          finishJob(job.id, false, (e as Error).message, job.attempts, job.max_attempts);
        }
        beat();
        job = claimJob(workerId);
      }
      await runQueuedRuns();
    } catch (e) {
      console.error("[worker] loop error", e);
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { stopping = true; console.log(`[worker] ${sig}, stopping after current job`); setTimeout(() => process.exit(0), 3000); });
loop();
