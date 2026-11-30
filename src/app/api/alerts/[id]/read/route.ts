import { assertSameOrigin, handle, json } from "@/server/http";
import { markAlertRead } from "@/server/watches";
import { requireAuth } from "@/server/watchApi";
export const runtime = "nodejs";
export const POST = handle(async (req, ctx) => {
  await assertSameOrigin(req);
  const owner = await requireAuth();
  const { id } = await ctx.params;
  markAlertRead(owner, id);
  return json({ ok: true });
});
