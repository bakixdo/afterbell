import { handle, json } from "@/server/http";
import { listForOwner } from "@/server/watches";
import { requireAuth } from "@/server/watchApi";
export const runtime = "nodejs";
export const GET = handle(async () => json(listForOwner(await requireAuth())));
