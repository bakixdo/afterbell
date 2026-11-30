import { NextResponse } from "next/server";
import { computePublicState, isSiteMode, type PublicState } from "@/server/publicState";

export const dynamic = "force-dynamic";

// Answer instantly from the last computed state and refresh in the background: computing it
// touches the RPC and the RHJ API (seconds), and the public site waits only a few seconds.
let last: { at: number; v: PublicState } | null = null;
let inflight: Promise<PublicState> | null = null;
const refresh = () => (inflight ??= computePublicState().then((v) => { last = { at: Date.now(), v }; return v; }).finally(() => { inflight = null; }));

/** Public, non-identifying engine state for the public site (afterbellagents.xyz on Vercel). */
export async function GET() {
  if (isSiteMode()) return NextResponse.json({ error: "This deployment is the public site, not the engine." }, { status: 404 });
  if (!last) await refresh();
  else if (Date.now() - last.at > 15_000) refresh().catch(() => {});
  return NextResponse.json(last!.v, { headers: { "cache-control": "public, max-age=15, s-maxage=15" } });
}
