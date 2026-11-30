import { generateSiweNonce } from "viem/siwe";
import { db, nowSec } from "@/server/db";
import { bad, clientIp, json, rateLimit } from "@/server/http";
export const runtime = "nodejs";
export async function GET() {
  if (!rateLimit(`nonce:${await clientIp()}`, 30, 600)) return bad("Too many requests", 429);
  const nonce = generateSiweNonce();
  db().prepare("DELETE FROM auth_nonces WHERE created_at < ?").run(nowSec() - 3600);
  db().prepare("INSERT INTO auth_nonces(nonce, created_at) VALUES (?, ?)").run(nonce, nowSec());
  return json({ nonce });
}
