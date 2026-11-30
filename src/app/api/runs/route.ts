import { createRun } from "@/server/runs";
import { startRun } from "@/server/orchestrator";
import { hermesStatus } from "@/server/hermes";
import { assertSameOrigin, bad, clientIp, handle, json, ownerKey, rateLimit, session } from "@/server/http";
import { db } from "@/server/db";

export const runtime = "nodejs";

export const POST = handle(async (req) => {
  await assertSameOrigin(req);
  const body = (await req.json().catch(() => null)) as { address?: unknown; size?: unknown } | null;
  const address = typeof body?.address === "string" ? body.address.trim() : "";
  const size = typeof body?.size === "string" ? body.size.trim().replace(/[,_\s]/g, "") : "";
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return bad("Enter a 0x token or pool address (42 characters).");
  if (!/^\d{1,30}(\.\d{1,18})?$/.test(size) || Number(size) <= 0) return bad("Enter a position size greater than zero, for example 10000.");
  const ip = await clientIp();
  if (!rateLimit(`run:${ip}`, Number(process.env.RUN_RATE_LIMIT || 6), 600)) return bad("Too many analyses from this address. Try again in a few minutes.", 429);
  const active = (db().prepare("SELECT COUNT(*) n FROM runs WHERE status IN ('queued','running')").get() as { n: number }).n;
  if (active >= Number(process.env.MAX_ACTIVE_RUNS || 3)) return bad("The analysis queue is full. Try again in a minute.", 503);
  const owner = await ownerKey(true);
  if (!rateLimit(`run-owner:${owner}`, Number(process.env.RUN_RATE_LIMIT || 6), 600)) return bad("Too many analyses from this browser. Try again in a few minutes.", 429);
  const mine = (db().prepare("SELECT COUNT(*) n FROM runs WHERE owner_address=? AND status IN ('queued','running')").get(owner) as { n: number }).n;
  if (mine >= 1) return bad("You already have an analysis running. Wait for it to finish or cancel it.", 429);
  // Hermes runs spend LLM credits: only for signed-in users unless explicitly allowed.
  const signedIn = !!(await session());
  const mode = hermesStatus().available && (signedIn || process.env.HERMES_ALLOW_ANONYMOUS === "1") ? "hermes" : "deterministic";
  const id = createRun({ address, size }, { mode, isPublic: false, owner });
  startRun(id);
  return json({ id, mode }, 201);
});
