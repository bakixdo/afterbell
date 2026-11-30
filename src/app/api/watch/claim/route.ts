import { assertSameOrigin, handle, json, HttpError } from "@/server/http";
import { claimPayment, WatchError } from "@/server/watches";
import { requireAuth } from "@/server/watchApi";
export const runtime = "nodejs";
export const POST = handle(async (req) => {
  await assertSameOrigin(req);
  const owner = await requireAuth();
  const b = (await req.json().catch(() => null)) as { orderId?: string; txHash?: string; chainId?: number } | null;
  if (!b?.orderId || !/^0x[0-9a-f]{64}$/.test(b.orderId) || !b.txHash) throw new HttpError(400, "orderId and txHash required");
  try {
    const r = await claimPayment(owner, b.orderId, b.txHash, typeof b.chainId === "number" ? b.chainId : null);
    return json(r);
  } catch (e) {
    if (e instanceof WatchError) return json({ error: e.message, code: e.code, retryable: e.status === 202 }, e.status === 202 ? 202 : e.status);
    throw e;
  }
});
