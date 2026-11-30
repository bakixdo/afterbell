/**
 * Run/task store and the single tool executor used both in-process
 * (deterministic mode) and by the MCP server (Hermes mode).
 */
import { createHash, randomBytes } from "node:crypto";
import { db, newId, nowIso } from "./db";
import { ANALYSIS_NETWORK } from "@/lib/config/networks";
import { SPECIALISTS, SPECIALIST_META, type Claim, type RunInput, type Specialist, type SpecialistResult } from "@/lib/agents/types";
import { runPair, runStock, runFlow, runExit, runReplay, runVerifier, QUOTE_TTL_SEC, type VerifierInput } from "@/lib/agents/specialists";
import { latestBlockNumber } from "@/lib/chain/rpc";
import type { ExitData } from "@/lib/agents/types";
import type { PairData } from "@/lib/agents/types";
import { jsonSafe } from "@/lib/math/units";
import { redact, redactDeep } from "@/lib/redact";

export type RunMode = "hermes" | "deterministic";

export interface RunRow {
  id: string;
  kind: string;
  mode: RunMode;
  status: string;
  is_public: number;
  owner_address: string | null;
  input_json: string;
  analysis_chain_id: number;
  pinned_block: number | null;
  pinned_timestamp: number | null;
  report_json: string | null;
  brief_json: string | null;
  error: string | null;
  hermes_json: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  cancel_requested: number;
}
export interface TaskRow {
  id: string;
  run_id: string;
  specialist: Specialist;
  executor: RunMode;
  status: string;
  depends_on: string;
  attempt: number;
  token_hash: string | null;
  input_json: string | null;
  output_json: string | null;
  error: string | null;
  process_json: string | null;
  started_at: string | null;
  finished_at: string | null;
}

export function emit(runId: string, type: string, payload: unknown, taskId?: string) {
  db().prepare("INSERT INTO run_events(run_id, at, type, task_id, json) VALUES (?,?,?,?,?)").run(runId, nowIso(), type, taskId ?? null, JSON.stringify(redactDeep(jsonSafe(payload))));
}

export function createRun(input: RunInput, opts: { mode: RunMode; isPublic: boolean; owner: string | null; kind?: "live" | "watch-check" | "watch-investigation" }): string {
  const id = newId("run", 10);
  const d = db();
  d.transaction(() => {
    d.prepare("INSERT INTO runs(id, kind, mode, status, is_public, owner_address, input_json, analysis_chain_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)").run(
      id, opts.kind ?? "live", opts.mode, "queued", opts.isPublic ? 1 : 0, opts.owner?.toLowerCase() ?? null, JSON.stringify(input), ANALYSIS_NETWORK.chainId, nowIso(),
    );
    for (const s of SPECIALISTS)
      d.prepare("INSERT INTO tasks(id, run_id, specialist, executor, status, depends_on) VALUES (?,?,?,?,?,?)").run(newId("task", 8), id, s, opts.mode, "pending", JSON.stringify(SPECIALIST_META[s].dependsOn));
  })();
  emit(id, "run.created", { input, mode: opts.mode });
  return id;
}

export const getRun = (id: string) => db().prepare("SELECT * FROM runs WHERE id = ?").get(id) as RunRow | undefined;
export const getTasks = (runId: string) => db().prepare("SELECT * FROM tasks WHERE run_id = ? ORDER BY rowid").all(runId) as TaskRow[];
export const getTask = (runId: string, s: Specialist) => db().prepare("SELECT * FROM tasks WHERE run_id = ? AND specialist = ?").get(runId, s) as TaskRow | undefined;
export const getTaskById = (id: string) => db().prepare("SELECT * FROM tasks WHERE id = ?").get(id) as TaskRow | undefined;

/** Issue a one-time task token for an external (Hermes) executor; only its hash is stored. */
export function issueTaskToken(taskId: string): string {
  const token = "abt_" + randomBytes(24).toString("base64url");
  db().prepare("UPDATE tasks SET token_hash = ? WHERE id = ?").run(hashToken(token), taskId);
  return token;
}
export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
export function taskForToken(token: string): TaskRow | undefined {
  if (!/^abt_[A-Za-z0-9_-]{20,64}$/.test(token)) return undefined;
  return db().prepare("SELECT * FROM tasks WHERE token_hash = ?").get(hashToken(token)) as TaskRow | undefined;
}

export function setTaskStatus(taskId: string, status: string, patch: Partial<Pick<TaskRow, "error" | "output_json" | "process_json" | "input_json">> = {}) {
  const t = getTaskById(taskId)!;
  const sets = ["status = ?"];
  const vals: unknown[] = [status];
  if (status === "running") sets.push("started_at = COALESCE(started_at, ?)"), vals.push(nowIso());
  if (["succeeded", "failed", "cancelled", "skipped"].includes(status)) sets.push("finished_at = ?"), vals.push(nowIso());
  for (const [k, v] of Object.entries(patch)) sets.push(`${k} = ?`), vals.push(k === "error" && v ? redact(v, 1000) : v);
  vals.push(taskId);
  db().prepare(`UPDATE tasks SET ${sets.join(", ")} WHERE id = ?`).run(...vals);
  emit(t.run_id, `task.${status}`, { specialist: t.specialist, error: patch.error ?? null }, taskId);
}

export function upstreamOutputs(runId: string) {
  const out: Partial<Record<Specialist, SpecialistResult<unknown>>> = {};
  for (const t of getTasks(runId)) if (t.output_json) out[t.specialist] = JSON.parse(t.output_json).result as SpecialistResult<unknown>;
  return out;
}

export interface ToolCallMeta {
  via: "mcp" | "in-process";
  callerPid?: number;
}

/**
 * Execute the specialist's single data tool for a task, persisting the tool
 * call, its evidence and the typed output. Idempotent: a task that already has
 * an output returns it without re-reading the chain.
 */
export async function executeSpecialistTool(runId: string, taskId: string, meta: ToolCallMeta): Promise<SpecialistResult<unknown>> {
  const run = getRun(runId);
  const task = getTaskById(taskId);
  if (!run || !task || task.run_id !== runId) throw new Error("unknown task");
  if (run.cancel_requested) throw new Error("run cancelled");
  if (task.output_json) return JSON.parse(task.output_json).result;
  const input = JSON.parse(run.input_json) as RunInput;
  const block = BigInt(run.pinned_block!);
  const up = upstreamOutputs(runId);
  const pairRes = up.pair as SpecialistResult<PairData | null> | undefined;
  const pair = pairRes?.data ?? null;
  for (const dep of SPECIALIST_META[task.specialist].dependsOn) {
    const dt = getTask(runId, dep);
    if (!dt || (dt.status !== "succeeded" && dt.status !== "skipped")) throw new Error(`dependency ${dep} not complete`);
  }
  const started = nowIso();
  const toolName = `afterbell_${task.specialist}`;
  let result: SpecialistResult<unknown>;
  try {
    switch (task.specialist) {
      case "pair":
        result = await runPair(input, block);
        break;
      case "stock":
        result = pair ? await runStock(pair, block) : skipped();
        break;
      case "flow":
        result = pair ? await runFlow(pair, block) : skipped();
        break;
      case "exit":
        result = pair ? await runExit(pair, block) : skipped();
        break;
      case "replay":
        result = pair ? await runReplay(pair, block) : skipped();
        break;
      case "verifier": {
        // Specialists (Hermes runs take minutes) analyse the pinned block. If that block's quote has
        // outlived its TTL, re-run the same deterministic route search at a fresh block so the
        // published exit is still current; the verifier checks it and discloses any drift.
        const exitUp = up.exit as SpecialistResult<ExitData> | undefined;
        let requote: SpecialistResult<ExitData> | null = null;
        if (pair && exitUp?.status === "ok" && exitUp.data && Math.floor(Date.now() / 1000) - exitUp.data.blockTimestamp > QUOTE_TTL_SEC - 15) {
          const fresh = BigInt((await latestBlockNumber()) - 2);
          if (fresh > BigInt(run.pinned_block!)) requote = await runExit(pair, fresh);
        }
        const vi: VerifierInput = {
          requote,
          block: run.pinned_block!, blockTimestamp: run.pinned_timestamp!, reportTime: Math.floor(Date.now() / 1000),
          pair: pairRes ?? { status: "unsupported", data: null, claims: [], evidence: [] },
          stock: (up.stock as VerifierInput["stock"]) ?? null, flow: (up.flow as VerifierInput["flow"]) ?? null,
          exit: (up.exit as VerifierInput["exit"]) ?? null, replay: (up.replay as VerifierInput["replay"]) ?? null,
        };
        result = runVerifier(vi);
        break;
      }
    }
  } catch (e) {
    db().prepare("INSERT INTO tool_calls(id, run_id, task_id, tool, via, args_json, ok, error, caller_pid, started_at, finished_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)").run(
      newId("tc", 8), runId, taskId, toolName, meta.via, JSON.stringify({ block: run.pinned_block }), 0, redact(e, 500), meta.callerPid ?? null, started, nowIso(),
    );
    emit(runId, "tool.failed", { specialist: task.specialist, tool: toolName, error: redact(e, 200) }, taskId);
    throw new Error(redact(e, 400));
  }
  const safe = redactDeep(jsonSafe(result)) as SpecialistResult<unknown>;
  const d = db();
  d.transaction(() => {
    for (const e of safe.evidence) d.prepare("INSERT OR IGNORE INTO evidence(id, run_id, task_id, json) VALUES (?,?,?,?)").run(e.id, runId, taskId, JSON.stringify(e));
    d.prepare("INSERT INTO tool_calls(id, run_id, task_id, tool, via, args_json, result_summary, evidence_ids, ok, caller_pid, started_at, finished_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").run(
      newId("tc", 8), runId, taskId, toolName, meta.via, JSON.stringify({ block: run.pinned_block, address: task.specialist === "pair" ? input.address : undefined }),
      `${safe.status}${safe.reason ? ": " + safe.reason : ""} — ${safe.claims.length} claims, ${safe.evidence.length} evidence`, JSON.stringify(safe.evidence.map((e) => e.id)), 1, meta.callerPid ?? null, started, nowIso(),
    );
    d.prepare("UPDATE tasks SET output_json = ? WHERE id = ?").run(JSON.stringify({ result: safe, findings: null }), taskId);
  })();
  emit(runId, "tool.called", { specialist: task.specialist, tool: toolName, via: meta.via, status: safe.status, claims: safe.claims.length, evidence: safe.evidence.length }, taskId);
  return safe;
}

function skipped(): SpecialistResult<null> {
  return { status: "unsupported", reason: "Skipped: market could not be resolved to a supported pair.", data: null, claims: [], evidence: [] };
}

export interface Findings {
  summary: string;
  notes: { text: string; kind: "fact" | "interpretation"; evidenceIds: string[] }[];
  author: "hermes" | "deterministic";
}

/** Validate + store a specialist's findings and complete the task. Facts must cite this task's evidence. */
export function submitFindings(taskId: string, f: Findings) {
  const task = getTaskById(taskId);
  if (!task?.output_json) throw new Error("Call the specialist data tool before submitting findings.");
  if (["succeeded", "failed", "cancelled"].includes(task.status)) throw new Error(`Task already ${task.status}.`);
  const out = JSON.parse(task.output_json) as { result: SpecialistResult<unknown>; findings: Findings | null };
  const ids = new Set(out.result.evidence.map((e) => e.id));
  const bad = f.notes.filter((n) => n.kind === "fact" && (n.evidenceIds.length === 0 || n.evidenceIds.some((id) => !ids.has(id))));
  if (bad.length) throw new Error(`Facts must cite evidence ids returned by your tool call: ${bad.map((b) => b.text.slice(0, 40)).join("; ")}`);
  const clean: Findings = {
    author: f.author,
    summary: f.summary.replace(/[\u0000-\u001f]/g, " ").slice(0, 800),
    notes: f.notes.slice(0, 12).map((n) => ({ kind: n.kind, text: n.text.replace(/[\u0000-\u001f]/g, " ").slice(0, 400), evidenceIds: n.evidenceIds.slice(0, 12) })),
  };
  db().prepare("UPDATE tasks SET output_json = ? WHERE id = ?").run(JSON.stringify({ result: out.result, findings: clean }), taskId);
  setTaskStatus(taskId, "succeeded");
}

/** Deterministic findings: restate the tool's claims (used when Hermes is not configured). */
export function deterministicFindings(r: SpecialistResult<unknown>): Findings {
  const notes = r.claims.map((c: Claim) => ({ text: c.text, kind: c.kind, evidenceIds: c.evidenceIds }));
  return { author: "deterministic", summary: r.status === "ok" ? notes.map((n) => n.text).slice(0, 2).join(" ") : `${r.status}: ${r.reason ?? ""}`, notes };
}
