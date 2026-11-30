import { latestBlockNumber } from "@/lib/chain/rpc";
import { readV3Pool, readTickMap, quoteV3Single } from "@/lib/chain/readers";
import { simulateExactInput, activeLiquidityFromTicks } from "@/lib/venues/v3math";
import type { Address } from "viem";

const POOL = (process.argv[2] || "0xd4eb21209c4d6093f80b5b84f5c45cc093ea14a3") as Address;
const block = BigInt((await latestBlockNumber()) - 3);
const { info } = await readV3Pool(POOL, block);
const { ticks, coveredRange } = await readTickMap(POOL, info.tick, info.tickSpacing, 6, block);
console.log("block", block, "tick", info.tick, "L", info.liquidity, "ticks", ticks.size, "L from map", activeLiquidityFromTicks(ticks, info.tick));
for (const [dir, amts] of [[false, [10n ** 17n, 10n ** 18n, 5n * 10n ** 18n, 40n * 10n ** 18n]], [true, [10n ** 6n * 100n, 10n ** 6n * 5000n]]] as const) {
  for (const a of amts) {
    const sim = simulateExactInput({ sqrtPriceX96: info.sqrtPriceX96, tick: info.tick, liquidity: info.liquidity, fee: info.fee, tickSpacing: info.tickSpacing, ticks, coveredRange }, a, dir);
    const [tin, tout] = dir ? [info.token0, info.token1] : [info.token1, info.token0];
    const q = await quoteV3Single(tin, tout, info.fee, a, block);
    console.log(dir ? "0->1" : "1->0", a, "sim", sim.amountOut, "quoter", q.amountOut, sim.amountOut === q.amountOut ? "EXACT" : "DIFF " + (sim.amountOut - q.amountOut), "crossed", sim.ticksCrossed, q.ticksCrossed);
  }
}
