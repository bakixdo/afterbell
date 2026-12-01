import { NextResponse } from "next/server";
import { checkExit, ExitCheckError } from "@/server/chainExit";
import { clientIp, rateLimit } from "@/server/http";
import { isSiteMode } from "@/server/publicState";
import { redact } from "@/lib/redact";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Public, read-only exit check on a non-Robinhood chain (Elysium first):
 *   GET /api/public/exit?chain=elysium&token=0x…&size=1000
 * Called from the public site (afterbellagents.xyz), so it allows that origin.
 * Same request within 20 s is served from cache; 10 checks per minute per client; 3 run at once.
 */
const FRESH_MS = 20_000, MAX_INFLIGHT = 3, TIMEOUT_MS = 90_000;
const cache = new Map<string, { at: number; v: unknown }>();
const inflight = new Map<string, Promise<unknown>>();

function cors(req: Request): Record<string, string> {
  const origin = req.headers.get("origin");
  const site = (process.env.AFTERBELL_SITE_URL || "").replace(/\/+$/, "");
  const allowed = new Set<string>();
  if (site) {
    allowed.add(site);
    try {
      const u = new URL(site);
      allowed.add(`${u.protocol}//${u.host.startsWith("www.") ? u.host.slice(4) : "www." + u.host}`);
    } catch { /* ignore */ }
  }
  return origin && allowed.has(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : { Vary: "Origin" };
}

const out = (req: Request, body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...cors(req) } });

export async function GET(req: Request) {
  if (isSiteMode()) return out(req, { error: "This deployment is the public site, not the engine." }, 404);
  const q = new URL(req.url).searchParams;
  const chain = (q.get("chain") || "elysium").toLowerCase();
  const token = (q.get("token") || "").trim().toLowerCase();
  const size = (q.get("size") || "").trim();
  if (!token || !size) return out(req, { error: "Give a token address and a size." }, 400);
  const key = `${chain}:${token}:${size}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < FRESH_MS) return out(req, hit.v);
  if (!rateLimit(`exit:${await clientIp()}`, 10, 60)) return out(req, { error: "Too many checks from you in the last minute. Try again shortly." }, 429);
  let p = inflight.get(key);
  if (!p) {
    if (inflight.size >= MAX_INFLIGHT) return out(req, { error: "Busy running other checks; try again in a few seconds." }, 429);
    p = Promise.race([
      checkExit(chain, token, size),
      new Promise((_, rej) => setTimeout(() => rej(new ExitCheckError(504, "The chain's public RPC is slow right now. Try again in a minute.")), TIMEOUT_MS)),
    ])
      .then((v) => {
        cache.set(key, { at: Date.now(), v });
        if (cache.size > 300) cache.delete(cache.keys().next().value as string);
        return v;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  try {
    return out(req, await p);
  } catch (e) {
    if (e instanceof ExitCheckError) return out(req, { error: e.message }, e.status);
    return out(req, { error: `Check failed: ${redact((e as Error).message.split("\n")[0], 160)}` }, 502);
  }
}
