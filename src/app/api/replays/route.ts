import { NextResponse } from "next/server";
import { replayIndex } from "@/server/replays";
export const runtime = "nodejs";
export async function GET() {
  return NextResponse.json({ replays: replayIndex() });
}
