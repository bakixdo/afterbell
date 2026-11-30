import { assertSameOrigin, clientIp, handle, json, rateLimit, HttpError } from "@/server/http";
import { createOrder, prepareWatch } from "@/server/watches";
import { mapWatchError, parseWatchInput, requireSession } from "@/server/watchApi";
export const runtime = "nodejs";
export const POST = handle(async (req) => {
  await assertSameOrigin(req);
  const s = await requireSession();
  const owner = s.address;
  if (!rateLimit(`order:${owner}`, Number(process.env.ORDER_RATE_LIMIT || 10), 600)) throw new HttpError(429, "Too many orders");
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const input = parseWatchInput(body);
  const payer = typeof body?.payer === "string" ? body.payer.toLowerCase() : s.wallets[0];
  if (!payer || !s.wallets.includes(payer)) throw new HttpError(400, "Link the wallet you will pay with first.");
  try {
    const cfg = await prepareWatch(input);
    return json(await createOrder(owner, cfg, undefined, payer), 201);
  } catch (e) {
    mapWatchError(e);
  }
});
