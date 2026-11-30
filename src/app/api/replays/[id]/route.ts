import { NextResponse } from "next/server";
import { replayView, DEFAULT_REPLAY_SIZE, isCached } from "@/server/replays";
import { clientIp, rateLimit } from "@/server/http";

export const runtime = "nodejs";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const size = new URL(req.url).searchParams.get("size") || DEFAULT_REPLAY_SIZE;
  // Uncached sizes cost a full re-derivation; limit how fast new ones can be requested.
  if (!isCached(id, size) && !rateLimit(`replay:${await clientIp()}`, Number(process.env.REPLAY_RATE_LIMIT || 60), 60)) return NextResponse.json({ error: "Too many replay requests. Try again in a minute." }, { status: 429 });
  try {
    const v = replayView(id, size);
    if (!v) return NextResponse.json({ error: "Replay not found" }, { status: 404 });
    return NextResponse.json(v, { headers: { "Cache-Control": "public, max-age=300" } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
