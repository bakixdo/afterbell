/**
 * AFTERBELL MCP server (stdio). Spawned by Hermes per its `mcp_servers` config.
 *
 * Surface (all read-only on-chain; writes only to AFTERBELL's own run store):
 *   Task-scoped (require a one-time task token issued by the run coordinator):
 *     afterbell_begin_task, afterbell_run_specialist, afterbell_submit_findings, afterbell_submit_brief
 *   Standalone reads (for interactive Hermes use via the skill):
 *     afterbell_resolve_market, afterbell_exit_quote, afterbell_get_report
 * No wallet signing, no job/watch management, no secrets are reachable from here.
 * NEVER write to stdout except via the MCP transport.
 */
import "../scripts/load-env";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { SPECIALIST_META } from "@/lib/agents/types";
import { executeSpecialistTool, getRun, submitFindings, taskForToken, upstreamOutputs, emit, hashToken } from "@/server/runs";
import { db } from "@/server/db";
import { latestBlockNumber } from "@/lib/chain/rpc";
import { runPair, runExit } from "@/lib/agents/specialists";
import { validateBrief, type Report } from "@/lib/report/assemble";
import { jsonSafe } from "@/lib/math/units";

console.log = (...a: unknown[]) => console.error(...a); // protect stdout

const server = new McpServer({ name: "afterbell", version: "0.1.0" });
const text = (o: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(jsonSafe(o)) }] });
const fail = (msg: string) => ({ content: [{ type: "text" as const, text: JSON.stringify({ error: msg }) }], isError: true });
const callerPid = () => process.ppid; // the Hermes process that spawned this stdio server

function requireTask(token: string) {
  const t = taskForToken(token);
  if (!t) throw new Error("Invalid or expired task token.");
  const run = getRun(t.run_id);
  if (!run || run.status !== "running") throw new Error("Run is not running.");
  if (run.cancel_requested) throw new Error("Run cancelled.");
  return { task: t, run };
}

server.registerTool(
  "afterbell_begin_task",
  { title: "Begin specialist task", description: "Start your AFTERBELL specialist task. Returns your role, deliverable and typed upstream inputs.", inputSchema: { task_token: z.string().min(10).max(80) } },
  async ({ task_token }) => {
    try {
      const { task, run } = requireTask(task_token);
      emit(run.id, "mcp.begin", { specialist: task.specialist, callerPid: callerPid(), mcpPid: process.pid }, task.id);
      const up = upstreamOutputs(run.id);
      const deps = SPECIALIST_META[task.specialist].dependsOn;
      return text({ specialist: task.specialist, deliverable: SPECIALIST_META[task.specialist].deliverable, pinnedBlock: run.pinned_block, chainId: run.analysis_chain_id, upstream: Object.fromEntries(deps.map((d) => [d, up[d] ? { status: up[d]!.status, reason: up[d]!.reason, claims: up[d]!.claims } : null])) });
    } catch (e) {
      return fail((e as Error).message);
    }
  },
);

server.registerTool(
  "afterbell_run_specialist",
  { title: "Run specialist data tool", description: "Execute your specialist's deterministic, read-only chain reads at the run's pinned block. Returns status, typed data, claims and evidence ids.", inputSchema: { task_token: z.string().min(10).max(80) } },
  async ({ task_token }) => {
    try {
      const { task, run } = requireTask(task_token);
      const r = await executeSpecialistTool(run.id, task.id, { via: "mcp", callerPid: callerPid() });
      return text({ status: r.status, reason: r.reason, claims: r.claims, evidence: r.evidence.map((e) => ({ id: e.id, kind: e.kind, summary: e.summary, block: e.block, txHash: e.txHash })), data: r.data });
    } catch (e) {
      return fail((e as Error).message);
    }
  },
);

const note = z.object({ text: z.string().min(1).max(400), kind: z.enum(["fact", "interpretation"]), evidenceIds: z.array(z.string().regex(/^ev_[0-9a-f]{12}$/)).max(12) });

server.registerTool(
  "afterbell_submit_findings",
  { title: "Submit specialist findings", description: "Complete your task. Facts must cite evidence ids from your afterbell_run_specialist result.", inputSchema: { task_token: z.string().min(10).max(80), summary: z.string().min(1).max(800), notes: z.array(note).max(12) } },
  async ({ task_token, summary, notes }) => {
    try {
      const { task } = requireTask(task_token);
      submitFindings(task.id, { author: "hermes", summary, notes });
      return text({ ok: true });
    } catch (e) {
      return fail((e as Error).message);
    }
  },
);

server.registerTool(
  "afterbell_submit_brief",
  {
    title: "Submit final brief",
    description: "Submit the final Hermes brief. Fact sentences must cite claim ids from the provided verified claims.",
    inputSchema: { task_token: z.string().min(10).max(80), sections: z.array(z.object({ heading: z.string().max(80), sentences: z.array(z.object({ text: z.string().max(400), kind: z.enum(["fact", "interpretation"]), claimIds: z.array(z.string()).max(8) })).max(8) })).min(1).max(6) },
  },
  async ({ task_token, sections }) => {
    try {
      if (!/^abb_[A-Za-z0-9_-]{20,64}$/.test(task_token)) throw new Error("Invalid brief token.");
      const row = db().prepare("SELECT id, hermes_json FROM runs WHERE status='running' AND hermes_json LIKE ?").get(`%${hashToken(task_token)}%`) as { id: string; hermes_json: string } | undefined;
      if (!row) throw new Error("Invalid or expired brief token.");
      const h = JSON.parse(row.hermes_json) as { briefTokenHash: string; report: Report; brief?: unknown };
      if (h.briefTokenHash !== hashToken(task_token)) throw new Error("Invalid brief token.");
      if (h.brief) throw new Error("Brief already submitted.");
      const brief = validateBrief({ sections }, h.report);
      db().prepare("UPDATE runs SET hermes_json=? WHERE id=?").run(JSON.stringify({ ...h, brief, briefCallerPid: callerPid() }), row.id);
      emit(row.id, "hermes.brief", { sections: brief.sections.length, callerPid: callerPid() });
      return text({ ok: true });
    } catch (e) {
      return fail((e as Error).message);
    }
  },
);

server.registerTool(
  "afterbell_resolve_market",
  { title: "Resolve market", description: "Read-only: resolve a Robinhood Chain token or Uniswap V2 pool address to a supported stock-paired market.", inputSchema: { address: z.string().regex(/^0x[0-9a-fA-F]{40}$/), size: z.string().regex(/^\d+(\.\d+)?$/).default("1") } },
  async ({ address, size }) => {
    try {
      const block = BigInt((await latestBlockNumber()) - 2);
      const r = await runPair({ address, size }, block);
      return text({ status: r.status, reason: r.reason, data: r.data, claims: r.claims });
    } catch (e) {
      return fail((e as Error).message);
    }
  },
);

server.registerTool(
  "afterbell_exit_quote",
  { title: "Quote exit to USDG", description: "Read-only: quote and fixed-block simulate selling `size` of the traded token into USDG on supported routes.", inputSchema: { address: z.string().regex(/^0x[0-9a-fA-F]{40}$/), size: z.string().regex(/^\d+(\.\d+)?$/) } },
  async ({ address, size }) => {
    try {
      const block = BigInt((await latestBlockNumber()) - 2);
      const p = await runPair({ address, size }, block);
      if (!p.data) return text({ status: p.status, reason: p.reason });
      const r = await runExit(p.data, block);
      return text({ status: r.status, reason: r.reason, data: r.data, claims: r.claims });
    } catch (e) {
      return fail((e as Error).message);
    }
  },
);

server.registerTool(
  "afterbell_get_report",
  { title: "Get public report", description: "Read-only: fetch a finished public AFTERBELL report by run id.", inputSchema: { run_id: z.string().regex(/^run_[A-Za-z0-9_-]{6,30}$/) } },
  async ({ run_id }) => {
    const r = getRun(run_id);
    if (!r || !r.is_public || r.status !== "succeeded") return fail("No public finished run with that id.");
    return text({ report: JSON.parse(r.report_json!), brief: JSON.parse(r.brief_json!) });
  },
);

await server.connect(new StdioServerTransport());
console.error("[afterbell-mcp] ready pid", process.pid, "parent", process.ppid);
