/**
 * Capture a reproducible Robinhood Chain mainnet replay for one V2 stock-paired
 * market and its USDG exit route. Every value is read from public RPC logs or
 * contract calls at a single pinned block; the output JSON records block
 * numbers, tx hashes and log indexes for each observation.
 *
 *   npm run replay:capture -- --pair 0x9b85... --days 7 --size 10000
 */
import "./load-env";
import { writeFileSync, mkdirSync } from "node:fs";
import { getAddress } from "viem";
import { captureReplay } from "@/lib/replay/capture";

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};

const cap = await captureReplay({
  pair: getAddress(arg("pair", "0x9b8537be0fd5cf9b2ad495c5a85130d5bae4769d")),
  days: Number(arg("days", "7")),
  stepSec: Number(arg("step", "3600")),
  checkSize: arg("size", "10000"),
  log: (...a) => console.error("[capture]", ...a),
});
const path = arg("out", "") || `data/replays/${cap.id}.json`;
mkdirSync("data/replays", { recursive: true });
writeFileSync(path, JSON.stringify(cap));
console.error("[capture] wrote", path);
if (cap.checks.some((c) => !c.ok)) process.exitCode = 2;
