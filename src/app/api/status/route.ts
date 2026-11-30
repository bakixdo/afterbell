import { hermesStatus } from "@/server/hermes";
import { json } from "@/server/http";
import { integrationStatus } from "@/server/status";
export const runtime = "nodejs";
export async function GET() {
  const h = hermesStatus();
  return json({ ...(await integrationStatus()), hermes: { available: h.available, version: h.version, reasons: h.reasons, mcpConfigured: h.mcpConfigured, providerKeyPresent: h.providerKeyPresent } });
}
