import { json, session } from "@/server/http";
import { PRIVY_APP_ID, privyConfigured } from "@/server/privy";
export const runtime = "nodejs";
export async function GET() {
  return json({ session: await session(), privy: { configured: privyConfigured(), appId: PRIVY_APP_ID || null } });
}
