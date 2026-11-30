import { getRun } from "@/server/runs";
import { canView } from "@/server/http";
import { db } from "@/server/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Server-sent events: run state transitions, replayed from the durable event log. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const run = getRun(id);
  if (!run || !(await canView(run))) return new Response("Not found", { status: 404 });
  let since = Number(req.headers.get("last-event-id") || new URL(req.url).searchParams.get("since") || 0) || 0;
  const enc = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream({
    start(controller) {
      const send = (s: string) => controller.enqueue(enc.encode(s));
      send("retry: 2000\n\n");
      const tick = () => {
        try {
          const rows = db().prepare("SELECT seq, at, type, task_id, json FROM run_events WHERE run_id=? AND seq>? ORDER BY seq LIMIT 200").all(id, since) as { seq: number; at: string; type: string; task_id: string | null; json: string }[];
          for (const r of rows) {
            since = r.seq;
            send(`id: ${r.seq}\nevent: ${r.type}\ndata: ${JSON.stringify({ seq: r.seq, at: r.at, type: r.type, taskId: r.task_id, data: JSON.parse(r.json) })}\n\n`);
          }
          const st = getRun(id)?.status;
          if (st && ["succeeded", "failed", "cancelled"].includes(st) && rows.length === 0) {
            send(`event: end\ndata: {"status":"${st}"}\n\n`);
            clearInterval(timer);
            controller.close();
          } else if (rows.length === 0) send(": keepalive\n\n");
        } catch {
          clearInterval(timer);
          try { controller.close(); } catch {}
        }
      };
      tick();
      timer = setInterval(tick, 700);
    },
    cancel() {
      clearInterval(timer);
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive", "X-Accel-Buffering": "no" } });
}
