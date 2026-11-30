import { NextResponse } from "next/server";
import { cookies, headers } from "next/headers";
import { createHash, randomBytes } from "node:crypto";
import { db, nowSec } from "./db";
import type { RunRow } from "./runs";

export const SESSION_COOKIE = "ab_session";
export const VIEWER_COOKIE = "ab_viewer";
const SESSION_TTL = 7 * 86400;
const secure = process.env.NODE_ENV === "production";

export const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export function json(data: unknown, status = 200, init?: ResponseInit) {
  return NextResponse.json(data, { status, ...init, headers: { "Cache-Control": "no-store", ...(init?.headers || {}) } });
}
export const bad = (msg: string, status = 400) => json({ error: msg }, status);

/** Reject cross-site state-changing requests (cookies are SameSite=Lax; this is defense in depth). */
export async function assertSameOrigin(req: Request) {
  if (req.method === "GET" || req.method === "HEAD") return;
  const ct = req.headers.get("content-type") || "";
  if (!ct.includes("application/json")) throw new HttpError(415, "Expected application/json");
  const origin = req.headers.get("origin");
  const h = await headers();
  const host = h.get("x-forwarded-host") || h.get("host");
  if (origin && host && new URL(origin).host !== host) throw new HttpError(403, "Cross-origin request rejected");
}

/**
 * The site's canonical origin for sign-in. Never derived from request headers in
 * production (a client controls Host). Dev falls back to localhost on the request port.
 */
export async function appOrigin(): Promise<URL> {
  if (process.env.APP_ORIGIN) return new URL(process.env.APP_ORIGIN);
  if (process.env.NODE_ENV === "production") throw new HttpError(503, "APP_ORIGIN is not configured; sign-in is disabled.");
  const host = (await headers()).get("host") || "localhost:3000";
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) throw new HttpError(503, "Set APP_ORIGIN to enable sign-in on a non-local host.");
  return new URL(`http://${host}`);
}

export class HttpError extends Error {
  constructor(public status: number, msg: string) {
    super(msg);
  }
}

export interface Session {
  /** owner identity: Privy DID, or a wallet address for wallet-only sessions (legacy name kept) */
  address: string;
  subject: string;
  wallets: string[];
  authMethod: "privy" | "siwe";
  profile: { email?: string | null; twitter?: string | null } | null;
}

async function sessionRow(): Promise<{ id_hash: string; row: { address: string; subject: string | null; wallets_json: string; auth_method: string; profile_json: string | null; expires_at: number } } | null> {
  const c = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!c || c.length > 100) return null;
  const id_hash = sha(c);
  const row = db().prepare("SELECT address, subject, wallets_json, auth_method, profile_json, expires_at FROM sessions WHERE id_hash=?").get(id_hash) as { address: string; subject: string | null; wallets_json: string; auth_method: string; profile_json: string | null; expires_at: number } | undefined;
  if (!row || row.expires_at < nowSec()) return null;
  return { id_hash, row };
}

export async function session(): Promise<Session | null> {
  const r = await sessionRow();
  if (!r) return null;
  const subject = (r.row.subject || r.row.address).toLowerCase();
  let wallets: string[] = [];
  try { wallets = JSON.parse(r.row.wallets_json || "[]"); } catch { wallets = []; }
  if (/^0x[0-9a-f]{40}$/.test(subject) && !wallets.includes(subject)) wallets.unshift(subject);
  return { address: subject, subject, wallets, authMethod: r.row.auth_method === "privy" ? "privy" : "siwe", profile: r.row.profile_json ? JSON.parse(r.row.profile_json) : null };
}

export async function createSession(subject: string, opts: { wallets?: string[]; method?: "privy" | "siwe"; profile?: Session["profile"] } = {}) {
  const token = randomBytes(32).toString("base64url");
  const sub = subject.toLowerCase();
  db().prepare("INSERT INTO sessions(id_hash, address, subject, wallets_json, auth_method, profile_json, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?)").run(
    sha(token), sub, sub, JSON.stringify((opts.wallets ?? []).map((w) => w.toLowerCase())), opts.method ?? "siwe", opts.profile ? JSON.stringify(opts.profile) : null, nowSec(), nowSec() + SESSION_TTL,
  );
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", secure, path: "/", maxAge: SESSION_TTL });
}

/** Attach a wallet (proven by signature) to the current session. */
export async function linkWalletToSession(address: string): Promise<boolean> {
  const r = await sessionRow();
  if (!r) return false;
  let wallets: string[] = [];
  try { wallets = JSON.parse(r.row.wallets_json || "[]"); } catch { wallets = []; }
  const a = address.toLowerCase();
  if (!wallets.includes(a)) wallets.push(a);
  db().prepare("UPDATE sessions SET wallets_json=? WHERE id_hash=?").run(JSON.stringify(wallets.slice(-10)), r.id_hash);
  return true;
}

export async function destroySession() {
  const jar = await cookies();
  const c = jar.get(SESSION_COOKIE)?.value;
  if (c) db().prepare("DELETE FROM sessions WHERE id_hash=?").run(sha(c));
  jar.delete(SESSION_COOKIE);
}

/** Anonymous viewer identity (for private runs started without signing in). */
export async function viewerId(create = false): Promise<string | null> {
  const jar = await cookies();
  let v = jar.get(VIEWER_COOKIE)?.value;
  if (!v && create) {
    v = randomBytes(24).toString("base64url");
    jar.set(VIEWER_COOKIE, v, { httpOnly: true, sameSite: "lax", secure, path: "/", maxAge: 30 * 86400 });
  }
  return v && /^[A-Za-z0-9_-]{20,64}$/.test(v) ? v : null;
}

export async function ownerKey(create = false): Promise<string | null> {
  const s = await session();
  if (s) return s.address.toLowerCase();
  const v = await viewerId(create);
  return v ? "anon:" + sha(v).slice(0, 32) : null;
}

export async function canView(run: RunRow): Promise<boolean> {
  if (run.is_public) return true;
  if (!run.owner_address) return false;
  const s = await session();
  if (s && s.address.toLowerCase() === run.owner_address) return true;
  const v = await viewerId(false);
  return !!v && run.owner_address === "anon:" + sha(v).slice(0, 32);
}

/** Fixed-window in-memory limiter (per process). */
const buckets = new Map<string, { n: number; reset: number }>();
export function rateLimit(key: string, limit: number, windowSec: number): boolean {
  const now = Date.now();
  if (buckets.size > 10_000) for (const [k, v] of buckets) if (v.reset < now) buckets.delete(k);
  const b = buckets.get(key);
  if (!b || b.reset < now) {
    buckets.set(key, { n: 1, reset: now + windowSec * 1000 });
    return true;
  }
  if (b.n >= limit) return false;
  b.n++;
  return true;
}

/**
 * Client IP for rate limiting. X-Forwarded-For is client-controlled, so only the
 * entries appended by our own proxies are trusted: TRUSTED_PROXY_HOPS=N takes the
 * N-th entry from the right. With no proxy configured (default) every request
 * shares one bucket per route, which still caps total load.
 */
export async function clientIp(): Promise<string> {
  const hops = Number(process.env.TRUSTED_PROXY_HOPS || 0);
  if (hops <= 0) return "direct";
  const parts = ((await headers()).get("x-forwarded-for") || "").split(",").map((s) => s.trim()).filter(Boolean);
  return parts[parts.length - hops] || "unknown";
}

export function handle(fn: (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>) {
  return async (req: Request, ctx: { params: Promise<Record<string, string>> }) => {
    try {
      return await fn(req, ctx);
    } catch (e) {
      if (e instanceof HttpError) return bad(e.message, e.status);
      console.error("[api]", e);
      return bad("Internal error", 500);
    }
  };
}
