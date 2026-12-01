/**
 * Public exit checker for non-Robinhood chains (Elysium first). Read-only: every official
 * Uniswap V2/V3/V4 route from the token into the chain's stablecoin is quoted at one pinned block,
 * the best route is executed against real pool state (eth_call), and gas is priced.
 * Nothing is signed or sent. Numbers are bigint base units until the JSON boundary.
 */
import { getAddress, isAddress, type Address } from "viem";
import { chainByKey, explorerUrl, type ChainKey } from "@/lib/config/chains";
import { chainClient, latestBlockNumber, withBackoff } from "@/lib/chain/rpc";
import { readToken } from "@/lib/chain/readers";
import { estimateGas, quoteRoute, simulateRoute, tokenExitRoutes } from "@/lib/venues/exit";
import { parseUnitsStrict, formatUnitsFixed } from "@/lib/math/units";
import { encodeFunctionData, type Hex } from "viem";
import { redact } from "@/lib/redact";

export const PUBLIC_EXIT_CHAINS: ChainKey[] = ["elysium"];

export interface ExitCheck {
  chain: { key: string; id: number; name: string; explorer: string };
  token: { address: string; symbol: string; name: string; decimals: number };
  quote: { address: string; symbol: string; decimals: number };
  size: string;
  sizeBase: string;
  block: number;
  blockTimestamp: number;
  checkedAt: string;
  routes: { id: string; label: string; ok: boolean; amountOut: string; amountOutFormatted: string | null; error: string | null; venues: string[]; hooks: string[] }[];
  best: null | {
    id: string; label: string; amountOut: string; amountOutFormatted: string;
    simulation: { status: string; reason: string | null; method: string };
    gas: { units: string; gasPriceWei: string; costUsd: string | null; method: string } | null;
    hooks: string[];
  };
  links: { block: string; token: string };
  notes: string[];
}

/** Route errors in plain words (raw RPC/revert text is not useful to a reader). */
function plainError(e: string | undefined): string {
  const m = e ?? "";
  if (/cannot absorb|not initialized|reverted inside the V4/i.test(m)) return redact(m, 160);
  if (/zero output/i.test(m)) return "Returns nothing at this size";
  if (/quoteExactInputSingle|revert/i.test(m)) return "No usable liquidity in this pool at this size";
  if (/rate limit|timed? ?out|429/i.test(m)) return "The chain's RPC did not answer in time";
  return "No quote at this block";
}

export class ExitCheckError extends Error {
  constructor(public status: number, msg: string) {
    super(msg);
  }
}

export async function checkExit(chainKey: string, tokenIn: string, size: string): Promise<ExitCheck> {
  if (!PUBLIC_EXIT_CHAINS.includes(chainKey as ChainKey)) throw new ExitCheckError(400, `Unsupported chain. Supported: ${PUBLIC_EXIT_CHAINS.join(", ")}.`);
  const ch = chainByKey(chainKey);
  const t = tokenIn.trim();
  if (!isAddress(t, { strict: false })) throw new ExitCheckError(400, "Paste a 0x… token contract address.");
  const token = getAddress(t.toLowerCase()) as Address;
  if (token.toLowerCase() === ch.quote.address.toLowerCase()) throw new ExitCheckError(400, `That is ${ch.quote.symbol}, the asset exits are priced in. Paste the token you hold.`);
  if (!/^\d{1,30}(\.\d{1,36})?$/.test(size.trim())) throw new ExitCheckError(400, "Enter a positive size, e.g. 1000 or 2.5.");

  const block = BigInt(await latestBlockNumber(ch)) - 2n;
  const code = await withBackoff(() => chainClient(ch).getCode({ address: token, blockNumber: block }));
  if (!code || code === "0x") throw new ExitCheckError(400, `No contract at ${token} on ${ch.name} (chain ${ch.chainId}).`);
  const { token: info } = await readToken(token, block, ch);
  let sizeBase: bigint;
  try {
    sizeBase = parseUnitsStrict(size.trim(), info.decimals);
  } catch (e) {
    throw new ExitCheckError(400, (e as Error).message);
  }
  if (sizeBase === 0n) throw new ExitCheckError(400, "Size must be greater than zero.");
  const blk = await withBackoff(() => chainClient(ch).getBlock({ blockNumber: block }));
  const fmt = (v: bigint) => formatUnitsFixed(v, ch.quote.decimals, Math.min(6, ch.quote.decimals));
  const hooksOf = (legs: { v4?: { hooks: Address } }[]) => legs.filter((l) => l.v4 && /[1-9a-f]/i.test(l.v4.hooks.slice(2))).map((l) => l.v4!.hooks);

  const routes = await tokenExitRoutes(token, block, ch);
  const quotes = await Promise.all(routes.map((r) => quoteRoute(r, sizeBase, block, ch)));
  const ok = quotes.filter((q) => q.ok && q.amountOut > 0n).sort((a, b) => (b.amountOut > a.amountOut ? 1 : b.amountOut < a.amountOut ? -1 : 0));

  let best: ExitCheck["best"] = null;
  if (ok.length) {
    const q = ok[0];
    const sim = await simulateRoute(q.route, sizeBase, block, q, ch);
    const calldata = encodeFunctionData({ abi: [{ type: "function", name: "exactInput", stateMutability: "payable", inputs: [{ type: "bytes" }, { type: "address" }, { type: "uint256" }, { type: "uint256" }], outputs: [] }] as const, functionName: "exactInput", args: [("0x" + "00".repeat(66)) as Hex, ch.quote.address, sizeBase, q.amountOut] });
    const gas = await estimateGas(sim.gasUsed ?? null, calldata, block, ch);
    const allV4 = q.route.legs.every((l) => l.venue === "uniswap-v4");
    best = {
      id: q.route.id, label: q.route.label, amountOut: q.amountOut.toString(), amountOutFormatted: fmt(q.amountOut),
      simulation: {
        status: sim.status, reason: sim.reason ? redact(sim.reason, 200) : null,
        method: allV4 ? "Official V4Quoter: every leg executed together inside the PoolManager at this block, then reverted" : "ExitSimulator via eth_call with state overrides: the route's real pool swaps at this block",
      },
      gas: gas ? { units: (gas.l2GasUnits + (gas.l1GasUnits ?? 0n)).toString(), gasPriceWei: gas.gasPriceWei.toString(), costUsd: gas.costUsdWad !== null ? formatUnitsFixed(gas.costUsdWad, 18, 4) : null, method: gas.method } : null,
      hooks: hooksOf(q.route.legs),
    };
  }
  return {
    chain: { key: ch.key, id: ch.chainId, name: ch.name, explorer: ch.explorer },
    token: { address: info.address, symbol: info.symbol, name: info.name, decimals: info.decimals },
    quote: { address: ch.quote.address, symbol: ch.quote.symbol, decimals: ch.quote.decimals },
    size: size.trim(), sizeBase: sizeBase.toString(), block: Number(block), blockTimestamp: Number(blk.timestamp), checkedAt: new Date().toISOString(),
    routes: quotes.map((q) => ({
      id: q.route.id, label: q.route.label, ok: q.ok, amountOut: q.amountOut.toString(), amountOutFormatted: q.ok ? fmt(q.amountOut) : null,
      error: q.ok ? null : plainError(q.error), venues: q.route.legs.map((l) => l.venue), hooks: hooksOf(q.route.legs),
    })),
    best,
    links: { block: explorerUrl(ch, "block", Number(block)), token: explorerUrl(ch, "address", info.address) },
    notes: [
      `Read-only. Pinned to ${ch.name} block ${block}; pool state moves every block, so re-check before you trade.`,
      `Sells the full size along one route (no splitting). Pools only from the official Uniswap V2/V3 factories and V4 PoolManager on chain ${ch.chainId}.`,
      "Pools with hooks run custom code; the quote includes the hook's effect at this block, but a hook can behave differently later.",
      `${ch.quote.symbol} is taken at $1 for gas pricing. Gas is shown separately, not deducted.`,
    ],
  };
}
