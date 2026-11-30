import { hermesStatus } from "@/server/hermes";
import { json } from "@/server/http";
import { integrationStatus } from "@/server/status";
import { scrub } from "@/server/publicState";
export const runtime = "nodejs";
export async function GET() {
  const h = hermesStatus();
  // public endpoint: scrub local paths (home folder) out of diagnostics
  return json(scrub({ ...(await integrationStatus()), hermes: { available: h.available, version: h.version, reasons: h.reasons, mcpConfigured: h.mcpConfigured, providerKeyPresent: h.providerKeyPresent } }));
}
