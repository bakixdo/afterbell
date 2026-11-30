import { parseSiweMessage, verifySiweMessage } from "viem/siwe";
import { createPublicClient, http } from "viem";
import { db, nowSec } from "@/server/db";
import { appOrigin, assertSameOrigin, bad, createSession, handle, json, linkWalletToSession, session } from "@/server/http";
import { privyConfigured } from "@/server/privy";
import { paymentConfig } from "@/lib/payments/config";
export const runtime = "nodejs";

export const POST = handle(async (req) => {
  await assertSameOrigin(req);
  const body = (await req.json().catch(() => null)) as { message?: string; signature?: string } | null;
  if (!body?.message || !body.signature || body.message.length > 2000 || !/^0x[0-9a-fA-F]+$/.test(body.signature)) return bad("message and signature required");
  const parsed = parseSiweMessage(body.message);
  const origin = await appOrigin();
  const host = origin.host;
  let uriOk = false;
  try { uriOk = !!parsed.uri && new URL(parsed.uri).origin === origin.origin; } catch { uriOk = false; }
  if (!parsed.address || !parsed.nonce || parsed.domain !== host || !uriOk) return bad("Sign-in message is for a different site.", 401);
  const n = db().prepare("SELECT nonce, created_at, used FROM auth_nonces WHERE nonce=?").get(parsed.nonce) as { created_at: number; used: number } | undefined;
  if (!n || n.used || n.created_at < nowSec() - 600) return bad("Sign-in request expired. Try again.", 401);
  const pc = paymentConfig();
  const client = createPublicClient({ transport: http(pc.rpcUrl) });
  const ok = await verifySiweMessage(client, { message: body.message, signature: body.signature as `0x${string}`, domain: host, nonce: parsed.nonce }).catch(() => false);
  if (!ok) return bad("Signature did not verify.", 401);
  const used = db().prepare("UPDATE auth_nonces SET used=1 WHERE nonce=? AND used=0").run(parsed.nonce);
  if (used.changes !== 1) return bad("Sign-in request already used.", 401);
  // Logged in (Privy): this signature proves wallet ownership and links it to the account.
  if (await session()) {
    await linkWalletToSession(parsed.address);
    return json({ address: parsed.address, linked: true });
  }
  if (privyConfigured()) return bad("Log in first, then link your wallet.", 401);
  // Dev fallback while Privy is not configured: a wallet-only session.
  await createSession(parsed.address, { wallets: [parsed.address], method: "siwe" });
  return json({ address: parsed.address, linked: false });
});
