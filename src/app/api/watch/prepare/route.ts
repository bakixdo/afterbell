import { assertSameOrigin, clientIp, handle, json, rateLimit, HttpError } from "@/server/http";
import { prepareWatch } from "@/server/watches";
import { mapWatchError, parseWatchInput, requireAuth } from "@/server/watchApi";
import { paymentConfig } from "@/lib/payments/config";
export const runtime = "nodejs";
export const POST = handle(async (req) => {
  await assertSameOrigin(req);
  await requireAuth();
  if (!rateLimit(`prep:${await clientIp()}`, 20, 600)) throw new HttpError(429, "Too many requests");
  const input = parseWatchInput(await req.json().catch(() => null));
  try {
    const cfg = await prepareWatch(input);
    const pc = paymentConfig().public;
    return json({ config: cfg, payment: pc });
  } catch (e) {
    mapWatchError(e);
  }
});
