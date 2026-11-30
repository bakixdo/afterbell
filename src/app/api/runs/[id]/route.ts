import { getRun, getTasks } from "@/server/runs";
import { publicTask } from "@/server/runView";
import { sixHermesExecutions } from "@/server/orchestrator";
import { bad, canView, handle, json } from "@/server/http";
import { db } from "@/server/db";

export const runtime = "nodejs";

export const GET = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  const run = getRun(id);
  if (!run || !(await canView(run))) return bad("Run not found", 404);
  const tasks = getTasks(id).map(publicTask);
  const toolCalls = db().prepare("SELECT id, task_id, tool, via, result_summary, evidence_ids, ok, error, caller_pid, started_at, finished_at FROM tool_calls WHERE run_id=? ORDER BY started_at").all(id);
  const evidence = (db().prepare("SELECT json FROM evidence WHERE run_id=?").all(id) as { json: string }[]).map((r) => JSON.parse(r.json));
  return json({
    run: { id: run.id, kind: run.kind, mode: run.mode, status: run.status, isPublic: !!run.is_public, input: JSON.parse(run.input_json), chainId: run.analysis_chain_id, pinnedBlock: run.pinned_block, pinnedTimestamp: run.pinned_timestamp, error: run.error, createdAt: run.created_at, startedAt: run.started_at, finishedAt: run.finished_at },
    tasks, toolCalls, evidence,
    report: run.report_json ? JSON.parse(run.report_json) : null,
    brief: run.brief_json ? JSON.parse(run.brief_json) : null,
    hermesExecutions: sixHermesExecutions(id),
  });
});
