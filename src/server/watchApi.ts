import { HttpError, session } from "./http";
import { WatchError } from "./watches";

export async function requireAuth() {
  const s = await session();
  if (!s) throw new HttpError(401, "Log in first.");
  return s.address;
}

export async function requireSession() {
  const s = await session();
  if (!s) throw new HttpError(401, "Log in first.");
  return s;
}

export function mapWatchError(e: unknown): never {
  if (e instanceof WatchError) throw new HttpError(e.status, `${e.code}: ${e.message}`);
  throw e;
}

export function parseWatchInput(body: { address?: unknown; size?: unknown; thresholdUsdg?: unknown } | null) {
  const address = typeof body?.address === "string" ? body.address.trim() : "";
  const size = typeof body?.size === "string" ? body.size.replace(/[,_\s]/g, "") : "";
  const thresholdUsdg = typeof body?.thresholdUsdg === "string" ? body.thresholdUsdg.replace(/[,_\s]/g, "") : "";
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) throw new HttpError(400, "Enter a 0x token or pool address.");
  if (!/^\d{1,30}(\.\d{1,18})?$/.test(size) || Number(size) <= 0) throw new HttpError(400, "Enter a position size greater than zero.");
  if (!/^\d{1,18}(\.\d{1,6})?$/.test(thresholdUsdg) || Number(thresholdUsdg) <= 0) throw new HttpError(400, "Enter a USDG threshold greater than zero.");
  return { address, size, thresholdUsdg };
}
