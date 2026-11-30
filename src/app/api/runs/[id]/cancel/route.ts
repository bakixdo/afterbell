import { getRun } from "@/server/runs";
import { requestCancel } from "@/server/orchestrator";
import { assertSameOrigin, bad, canView, handle, json } from "@/server/http";

export const runtime = "nodejs";
export const POST = handle(async (req, ctx) => {
  await assertSameOrigin(req);
  const { id } = await ctx.params;
  const run = getRun(id);
  if (!run || !(await canView(run)) || run.is_public) return bad("Run not found", 404);
  if (!["queued", "running"].includes(run.status)) return bad(`Run already ${run.status}`, 409);
  requestCancel(id);
  return json({ ok: true });
});
