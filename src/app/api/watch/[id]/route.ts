import { assertSameOrigin, handle, json, HttpError } from "@/server/http";
import { setPaused } from "@/server/watches";
import { mapWatchError, requireAuth } from "@/server/watchApi";
export const runtime = "nodejs";
export const POST = handle(async (req, ctx) => {
  await assertSameOrigin(req);
  const owner = await requireAuth();
  const { id } = await ctx.params;
  const b = (await req.json().catch(() => null)) as { action?: string } | null;
  if (b?.action !== "pause" && b?.action !== "resume") throw new HttpError(400, "action must be pause or resume");
  try {
    setPaused(owner, id, b.action === "pause");
  } catch (e) {
    mapWatchError(e);
  }
  return json({ ok: true });
});
