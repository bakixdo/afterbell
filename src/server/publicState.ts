/**
 * Everything the public pages show that depends on the engine (database, worker, Hermes).
 *
 * Engine (the Mac / any server with the database): computed locally, and served at /api/public/state.
 * Site (Vercel, AFTERBELL_ENGINE_URL set): fetched from the engine with a short timeout and cached;
 * when the engine is unreachable the last good copy is used, then the bundled data/site-snapshot.json.
 * The page always knows which one it got (`source`), so it never presents a snapshot as live.
 *
 * Only public, non-identifying data goes in here: no run owners, local paths or process internals.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { RunRow, TaskRow } from "./runs";
import type { Report } from "@/lib/report/assemble";
import type { HermesStatus } from "./hermes";

export type PublicTask = Pick<TaskRow, "id" | "run_id" | "specialist" | "executor" | "status" | "attempt" | "started_at" | "finished_at">;
export type PublicRun = Pick<RunRow, "id" | "kind" | "mode" | "status" | "pinned_block" | "pinned_timestamp" | "created_at" | "started_at" | "finished_at"> & { model: string | null };
export type PublicHermes = Omit<HermesStatus, "binary" | "home"> & { binary: null; home: string };

export interface PublicState {
  v: 1;
  generatedAt: string;
  source: "live" | "cached" | "snapshot";
  engineOnline: boolean;
  latestRun: { run: PublicRun; tasks: PublicTask[]; report: Report } | null;
  sixHermes: { ok: boolean; version: string | null; detail: string; executions: { specialist: string; startedAt: string | null; finishedAt: string | null; mcpCalls: number }[] } | null;
  runsTotal: number;
  recentRuns: { id: string; mode: string; finished_at: string; input_json: string; durs: string }[];
  hermes: PublicHermes;
  integration: Awaited<ReturnType<typeof import("./status").integrationStatus>> & { hermes?: unknown };
}

const ENGINE = (process.env.AFTERBELL_ENGINE_URL || "").replace(/\/+$/, "");
export const isSiteMode = () => !!ENGINE;

/** Strip anything that identifies the machine (home folder paths). */
export function scrub<T>(v: T): T {
  const home = process.env.HOME || "";
  const s = JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));
  const cleaned = s
    .replace(home ? new RegExp(home.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g") : /$^/, "~")
    .replace(/\/(Users|home)\/[^/"\\\s]+/g, "~");
  return JSON.parse(cleaned) as T;
}

/* ------------------------------ engine side ------------------------------ */

export async function computePublicState(): Promise<PublicState> {
  const [{ db }, { latestPublicRun }, { sixHermesExecutions }, { hermesStatus }, { integrationStatus }] = await Promise.all([
    import("./db"), import("./publicRuns"), import("./orchestrator"), import("./hermes"), import("./status"),
  ]);
  const pub = latestPublicRun();
  const model = (() => { try { return pub?.run.hermes_json ? ((JSON.parse(pub.run.hermes_json) as { model?: string | null }).model ?? null) : null; } catch { return null; } })();
  const six = pub ? sixHermesExecutions(pub.run.id) : null;
  const runsTotal = (() => { try { return (db().prepare("SELECT COUNT(*) n FROM runs WHERE status='succeeded'").get() as { n: number }).n; } catch { return 0; } })();
  const recentRuns = (() => {
    try {
      return db().prepare("SELECT r.id, r.mode, r.finished_at, r.input_json, (SELECT GROUP_CONCAT(t.specialist || ':' || CAST((julianday(t.finished_at)-julianday(t.started_at))*86400 AS INTEGER), ',') FROM tasks t WHERE t.run_id=r.id) AS durs FROM runs r WHERE r.status='succeeded' AND r.is_public=1 ORDER BY r.finished_at DESC LIMIT 6").all() as PublicState["recentRuns"];
    } catch { return []; }
  })();
  const hs = hermesStatus();
  const integration = await integrationStatus();
  return scrub<PublicState>({
    v: 1, generatedAt: new Date().toISOString(), source: "live", engineOnline: true,
    latestRun: pub ? {
      run: {
        id: pub.run.id, kind: pub.run.kind, mode: pub.run.mode, status: pub.run.status, pinned_block: pub.run.pinned_block, pinned_timestamp: pub.run.pinned_timestamp,
        created_at: pub.run.created_at, started_at: pub.run.started_at, finished_at: pub.run.finished_at, model,
      },
      tasks: pub.tasks.map((t) => ({ id: t.id, run_id: t.run_id, specialist: t.specialist, executor: t.executor, status: t.status, attempt: t.attempt, started_at: t.started_at, finished_at: t.finished_at })),
      report: pub.report,
    } : null,
    sixHermes: six ? { ok: six.ok, version: six.version, detail: six.detail, executions: six.executions.map((e) => ({ specialist: e.specialist, startedAt: e.startedAt, finishedAt: e.finishedAt, mcpCalls: e.mcpCalls })) } : null,
    runsTotal, recentRuns,
    hermes: { ...hs, binary: null, home: "~/.hermes/profiles/" + (process.env.HERMES_PROFILE || "afterbell") },
    integration,
  });
}

/* ------------------------------- site side ------------------------------- */

let cache: { at: number; v: PublicState } | null = null;
const FRESH_MS = 30_000;

function bundledSnapshot(): PublicState | null {
  const f = join(/*turbopackIgnore: true*/ process.cwd(), "data/site-snapshot.json");
  if (!existsSync(f)) return null;
  try { return { ...(JSON.parse(readFileSync(f, "utf8")) as PublicState), source: "snapshot", engineOnline: false }; } catch { return null; }
}

export async function getPublicState(): Promise<PublicState | null> {
  if (!isSiteMode()) return computePublicState();
  if (cache && Date.now() - cache.at < FRESH_MS) return cache.v;
  try {
    const r = await fetch(`${ENGINE}/api/public/state`, { cache: "no-store", signal: AbortSignal.timeout(4000), headers: { accept: "application/json" } });
    if (!r.ok) throw new Error(`engine ${r.status}`);
    const v = (await r.json()) as PublicState;
    if (v?.v !== 1) throw new Error("bad engine payload");
    cache = { at: Date.now(), v: { ...v, source: "live", engineOnline: true } };
    return cache.v;
  } catch {
    if (cache) return { ...cache.v, source: "cached", engineOnline: false };
    return bundledSnapshot();
  }
}
