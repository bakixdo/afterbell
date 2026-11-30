import { json } from "@/server/http";
import { paymentConfig } from "@/lib/payments/config";
export const runtime = "nodejs";
export async function GET() {
  return json(paymentConfig().public);
}
