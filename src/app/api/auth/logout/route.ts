import { assertSameOrigin, destroySession, handle, json } from "@/server/http";
export const runtime = "nodejs";
export const POST = handle(async (req) => {
  await assertSameOrigin(req);
  await destroySession();
  return json({ ok: true });
});
