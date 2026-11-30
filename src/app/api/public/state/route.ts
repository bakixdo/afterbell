import { NextResponse } from "next/server";
import { computePublicState, isSiteMode } from "@/server/publicState";

export const dynamic = "force-dynamic";

/** Public, non-identifying engine state for the public site (afterbellagents.xyz on Vercel). */
export async function GET() {
  if (isSiteMode()) return NextResponse.json({ error: "This deployment is the public site, not the engine." }, { status: 404 });
  const state = await computePublicState();
  return NextResponse.json(state, { headers: { "cache-control": "public, max-age=15, s-maxage=15" } });
}
