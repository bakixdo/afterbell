/**
 * Run coordinator: pins one block, then drives the specialist DAG
 *   pair → (stock, flow, exit, replay in parallel) → verifier → brief
 * in either Hermes mode (one Hermes process per specialist + one for the brief)
 * or deterministic mode (same tools in-process, labelled as such).
 */
import { randomBytes } from "node:crypto";
import { db, nowIso } from "./db";
import { latestBlockNumber, blockTimestamp } from "@/lib/chain/rpc";
import { SPECIALIST_META, type Specialist, type SpecialistResult } from "@/lib/agents/types";
import { assembleReport, deterministicBrief, type Brief, type Report } from "@/lib/report/assemble";
import { deterministicFindings, emit, executeSpecialistTool, getRun, getTask, getTasks, hashToken, issueTaskToken, setTaskStatus, submitFindings, upstreamOutputs } from "./runs";
import { briefPrompt, hermesStatus, runHermesProcess, specialistPrompt } from "./hermes";
import { jsonSafe } from "@/lib/math/units";
import { redact } from "@/lib/redact";

const TASK_TIMEOUT_MS = Number(process.env.TASK_TIMEOUT_MS || 180_000);
const HERMES_TASK_TIMEOUT_MS = Number(process.env.HERMES_TASK_TIMEOUT_MS || 300_000);
const MAX_ATTEMPTS = Number(process.env.TASK_MAX_ATTEMPTS || 2);

class Cancelled extends Error {}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((res, rej) => {
    const t = setTimeout(() => rej(new Error(`${label} timed out after ${ms}ms`)), ms);
    p.then((v) => (clearTimeout(t), res(v)), (e) => (clearTimeout(t), rej(e)));
  });
}

function checkCancel(runId: string) {
  if (getRun(runId)?.cancel_requested) throw new Cancelled("cancelled");
}

const running = new Set<string>();

export function startRun(runId: string) {
  if (running.has(runId)) return;
  running.add(runId);
  executeRun(runId)
    .catch((e) => console.error("[run]", runId, e))
    .finally(() => running.delete(runId));
}

export async function executeRun(runId: string): Promise<void> {
  // Claim atomically first, so two executors (web + worker) can never run the same run.
  const claimed = db().prepare("UPDATE runs SET status='running', started_at=? WHERE id=? AND status='queued'").run(nowIso(), runId);
  if (claimed.changes !== 1) return;
  const run = getRun(runId)!;
  let pinned: number, ts: number;
  try {
    pinned = (await latestBlockNumber()) - 2;
    ts = await blockTimestamp(pinned);
  } catch (e) {
    return failRun(runId, "Could not reach the mainnet RPC to pin a block: " + (e as Error).message);
  }
  db().prepare("UPDATE runs SET pinned_block=?, pinned_timestamp=? WHERE id=?").run(pinned, ts, runId);
  emit(runId, "run.started", { pinnedBlock: pinned, pinnedTimestamp: ts, mode: run.mode });
  const mode = run.mode;
  if (mode === "hermes") {
    const hs = hermesStatus(true);
    if (!hs.available) return failRun(runId, "Hermes became unavailable: " + hs.reasons.join(" "));
    db().prepare("UPDATE runs SET hermes_json=? WHERE id=?").run(JSON.stringify({ binary: hs.binary, version: hs.version, provider: hs.provider, model: hs.model }), runId);
  }
  try {
    await runTask(runId, "pair");
    const pairOk = (upstreamOutputs(runId).pair as SpecialistResult<unknown> | undefined)?.status === "ok";
    const middle: Specialist[] = ["stock", "flow", "exit", "replay"];
    if (pairOk) await Promise.all(middle.map((s) => runTask(runId, s)));
    else for (const s of middle) skipTask(runId, s);
    await runTask(runId, "verifier");
    checkCancel(runId);
    const report = assembleReport(runId, mode, { block: pinned, timestamp: ts }, upstreamOutputs(runId));
    let brief: Brief;
    if (mode === "hermes") brief = await hermesBrief(runId, report);
    else brief = deterministicBrief(report);
    db().prepare("UPDATE runs SET status='succeeded', finished_at=?, report_json=?, brief_json=? WHERE id=?").run(nowIso(), JSON.stringify(jsonSafe(report)), JSON.stringify(brief), runId);
    emit(runId, "run.succeeded", { status: report.status, exit: report.headline.netExitUsdg, sixHermesExecutions: sixHermesExecutions(runId).ok });
  } catch (e) {
    if (e instanceof Cancelled) {
      for (const t of getTasks(runId)) if (["pending", "running"].includes(t.status)) setTaskStatus(t.id, "cancelled");
      db().prepare("UPDATE runs SET status='cancelled', finished_at=? WHERE id=?").run(nowIso(), runId);
      emit(runId, "run.cancelled", {});
      return;
    }
    failRun(runId, (e as Error).message);
  }
}

function failRun(runId: string, rawMsg: string) {
  const msg = redact(rawMsg, 1000);
  for (const t of getTasks(runId)) if (["pending", "running"].includes(t.status)) setTaskStatus(t.id, "failed", { error: "run failed" });
  db().prepare("UPDATE runs SET status='failed', finished_at=?, error=? WHERE id=?").run(nowIso(), msg.slice(0, 1000), runId);
  emit(runId, "run.failed", { error: msg.slice(0, 300) });
}

function skipTask(runId: string, s: Specialist) {
  const t = getTask(runId, s)!;
  const result: SpecialistResult<null> = { status: "unsupported", reason: "Skipped: the Pair specialist did not resolve a supported market.", data: null, claims: [], evidence: [] };
  db().prepare("UPDATE tasks SET output_json=? WHERE id=?").run(JSON.stringify({ result, findings: null }), t.id);
  setTaskStatus(t.id, "skipped");
}

async function runTask(runId: string, s: Specialist): Promise<void> {
  const run = getRun(runId)!;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    checkCancel(runId);
    const t = getTask(runId, s)!;
    db().prepare("UPDATE tasks SET attempt=? WHERE id=?").run(attempt, t.id);
    setTaskStatus(t.id, "running");
    try {
      if (run.mode === "deterministic") {
        const res = await withTimeout(executeSpecialistTool(runId, t.id, { via: "in-process", callerPid: process.pid }), TASK_TIMEOUT_MS, `${s} specialist`);
        checkCancel(runId);
        submitFindings(t.id, deterministicFindings(res));
        db().prepare("UPDATE tasks SET process_json=? WHERE id=?").run(JSON.stringify({ executor: "deterministic", pid: process.pid }), t.id);
      } else {
        const token = issueTaskToken(t.id);
        const up = upstreamOutputs(runId);
        const upstream = Object.fromEntries(SPECIALIST_META[s].dependsOn.map((d) => [d, up[d] ? { status: up[d]!.status, reason: up[d]!.reason, claims: up[d]!.claims } : null]));
        const prompt = specialistPrompt({ specialist: s, title: SPECIALIST_META[s].title, deliverable: SPECIALIST_META[s].deliverable, token, runId, upstream });
        emit(runId, "hermes.spawn", { specialist: s, attempt }, t.id);
        const proc = await runHermesProcess({ runId, prompt, timeoutMs: HERMES_TASK_TIMEOUT_MS, maxTurns: 10 });
        db().prepare("UPDATE tasks SET process_json=? WHERE id=?").run(JSON.stringify({ executor: "hermes", ...proc }), t.id);
        emit(runId, "hermes.exit", { specialist: s, pid: proc.pid, exitCode: proc.exitCode, durationMs: proc.durationMs, timedOut: proc.timedOut }, t.id);
        if (proc.cancelled) throw new Cancelled("cancelled");
        const after = getTask(runId, s)!;
        if (after.status !== "succeeded") throw new Error(proc.timedOut ? "Hermes specialist timed out" : `Hermes exited (${proc.exitCode}) without submitting findings`);
      }
      return;
    } catch (e) {
      if (e instanceof Cancelled) throw e;
      const msg = (e as Error).message.slice(0, 400);
      if (attempt >= MAX_ATTEMPTS) {
        setTaskStatus(t.id, "failed", { error: msg });
        throw new Error(`${s} specialist failed: ${msg}`);
      }
      // reset for retry (drop partial output so the tool re-executes)
      db().prepare("UPDATE tasks SET output_json=NULL, token_hash=NULL WHERE id=?").run(t.id);
      emit(runId, "task.retry", { specialist: s, attempt, error: msg }, t.id);
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
}

async function hermesBrief(runId: string, report: Report): Promise<Brief> {
  const token = "abb_" + randomBytes(24).toString("base64url");
  const prev = JSON.parse(getRun(runId)!.hermes_json || "{}");
  db().prepare("UPDATE runs SET hermes_json=? WHERE id=?").run(JSON.stringify({ ...prev, briefTokenHash: hashToken(token), report: jsonSafe(report) }), runId);
  const prompt = briefPrompt({ token, runId, claims: report.claims.map((c) => ({ id: c.id, specialist: c.specialist, kind: c.kind, text: c.text })), headline: report.headline, gaps: report.verification?.gaps ?? [] });
  emit(runId, "hermes.spawn", { specialist: "brief" });
  const proc = await runHermesProcess({ runId, prompt, timeoutMs: HERMES_TASK_TIMEOUT_MS, maxTurns: 4 });
  emit(runId, "hermes.exit", { specialist: "brief", pid: proc.pid, exitCode: proc.exitCode, durationMs: proc.durationMs });
  const h = JSON.parse((getRun(runId)!.hermes_json as string) || "{}");
  if (h.brief) return { ...h.brief, process: { pid: proc.pid, startedAt: proc.startedAt, finishedAt: proc.finishedAt } } as Brief;
  const b = deterministicBrief(report);
  return { ...b, label: "Deterministic brief — Hermes brief process did not submit a valid brief" };
}

/**
 * Only true when the run contains six actual Hermes specialist executions:
 * six tasks with executor=hermes, a recorded process, an MCP tool call from a
 * distinct process, and findings authored by Hermes.
 */
export function sixHermesExecutions(runId: string): { ok: boolean; version: string | null; detail: string; executions: { specialist: string; pid: number | null; startedAt: string | null; finishedAt: string | null; mcpCalls: number }[] } {
  const tasks = getTasks(runId);
  const calls = db().prepare("SELECT task_id, via, caller_pid FROM tool_calls WHERE run_id=?").all(runId) as { task_id: string; via: string; caller_pid: number | null }[];
  const execs = tasks.map((t) => {
    const p = t.process_json ? JSON.parse(t.process_json) : {};
    const f = t.output_json ? JSON.parse(t.output_json).findings : null;
    const mcp = calls.filter((c) => c.task_id === t.id && c.via === "mcp");
    return { specialist: t.specialist, executor: p.executor, pid: p.pid ?? null, startedAt: t.started_at, finishedAt: t.finished_at, mcpCalls: mcp.length, author: f?.author, status: t.status };
  });
  const hermes = execs.filter((e) => e.executor === "hermes" && e.status === "succeeded" && e.pid && e.mcpCalls > 0 && e.author === "hermes");
  const pids = new Set(hermes.map((e) => e.pid));
  const version: string | null = JSON.parse(getRun(runId)?.hermes_json || "{}").version ?? null;
  const testDouble = !!version && /test double|stub/i.test(version);
  const ok = hermes.length === 6 && pids.size === 6 && !!version && !testDouble;
  const detail = testDouble
    ? `Executed by a test double (${version}), not Hermes Agent; ${hermes.length}/6 specialist processes recorded.`
    : ok ? `Six Hermes specialist processes recorded (${version}), each with MCP tool calls and Hermes-authored findings.` : `${hermes.length}/6 Hermes specialist executions recorded.`;
  return { ok, version, detail, executions: execs.map(({ specialist, pid, startedAt, finishedAt, mcpCalls }) => ({ specialist, pid, startedAt, finishedAt, mcpCalls })) };
}

export function requestCancel(runId: string) {
  db().prepare("UPDATE runs SET cancel_requested=1 WHERE id=? AND status IN ('queued','running')").run(runId);
  emit(runId, "run.cancel_requested", {});
}
