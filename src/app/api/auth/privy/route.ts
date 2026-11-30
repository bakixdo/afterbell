import { assertSameOrigin, bad, clientIp, createSession, handle, json, rateLimit } from "@/server/http";
import { privyConfigured, verifyPrivyLogin } from "@/server/privy";
export const runtime = "nodejs";

/** Exchange a Privy access token (+ optional identity token) for an AFTERBELL session. */
export const POST = handle(async (req) => {
  await assertSameOrigin(req);
  if (!privyConfigured()) return bad("Privy login is not configured on this server yet.", 503);
  if (!rateLimit(`privy:${await clientIp()}`, 60, 600)) return bad("Too many login attempts. Try again shortly.", 429);
  const b = (await req.json().catch(() => null)) as { accessToken?: string; identityToken?: string | null } | null;
  if (!b?.accessToken) return bad("accessToken required");
  try {
    const id = await verifyPrivyLogin(b.accessToken, b.identityToken ?? null);
    await createSession(id.did, { wallets: id.wallets, method: "privy", profile: { email: id.email, twitter: id.twitter } });
    return json({ subject: id.did, wallets: id.wallets });
  } catch {
    return bad("Login could not be verified. Please try again.", 401);
  }
});
