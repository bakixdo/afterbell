/**
 * Verify an analysis chain profile on-chain, then (optionally) run a real exit for a token.
 *   npm run chain:probe -- elysium
 *   npm run chain:probe -- elysium 0xTOKEN 1000
 *
 * Checks: RPC answers with the profile's chain ID; every listed contract has code;
 * QuoterV2.factory() == V3 factory and QuoterV2.WETH9() == wrapped native;
 * quote and wrapped-native symbol/decimals match the profile.
 * Exit: every route from the official Uniswap V2/V3 factories into the quote asset is quoted,
 * the best one is executed against real pool state with eth_call (ExitSimulator + state overrides),
 * and gas is priced. Read-only; nothing is sent.
 */
import "./load-env";
import { encodeFunctionData, formatUnits, getAddress, parseAbi, type Address, type Hex } from "viem";
import { chainByKey, chainRpcUrl } from "@/lib/config/chains";
import { chainClient, latestBlockNumber, withBackoff } from "@/lib/chain/rpc";
import { readToken } from "@/lib/chain/readers";
import { estimateGas, quoteRoute, simulateRoute, tokenExitRoutes } from "@/lib/venues/exit";
import { parseUnitsStrict } from "@/lib/math/units";

const [key = "elysium", tokenArg, sizeArg = "1"] = process.argv.slice(2);
const ch = chainByKey(key);
const c = chainClient(ch);
let failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

const host = (() => { try { return new URL(chainRpcUrl(ch)).host; } catch { return "rpc"; } })();
console.log(`\n${ch.name} (chain ${ch.chainId}) via ${host}\n`);

const id = await withBackoff(() => c.getChainId());
check("RPC chain ID", id === ch.chainId, `${id}`);
const head = BigInt(await latestBlockNumber(ch));
const block = head - 2n;
const blk = await withBackoff(() => c.getBlock({ blockNumber: block }));
check("Head is fresh", Math.floor(Date.now() / 1000) - Number(blk.timestamp) < 120, `block ${block}, ${Math.floor(Date.now() / 1000) - Number(blk.timestamp)}s old`);

const contracts: [string, Address][] = [
  ["multicall3", ch.multicall3],
  ["V2 factory", ch.uniswap.v2Factory],
  ["V3 factory", ch.uniswap.v3Factory],
  ["V3 QuoterV2", ch.uniswap.v3QuoterV2],
  ["V3 TickLens", ch.uniswap.v3TickLens],
  ["SwapRouter02", ch.uniswap.swapRouter02],
  [`${ch.quote.symbol}`, ch.quote.address],
  [`${ch.wrappedNative.symbol}`, ch.wrappedNative.address],
  ...(ch.uniswap.v4 ? ([["V4 PoolManager", ch.uniswap.v4.poolManager], ["V4 StateView", ch.uniswap.v4.stateView], ["V4 Quoter", ch.uniswap.v4.quoter]] as [string, Address][]) : []),
];
for (const [name, a] of contracts) {
  const code = await withBackoff(() => c.getCode({ address: a, blockNumber: block }));
  check(`${name} has code`, !!code && code !== "0x", a);
}
const quoterAbi = parseAbi(["function factory() view returns (address)", "function WETH9() view returns (address)"]);
const qf = await withBackoff(() => c.readContract({ address: ch.uniswap.v3QuoterV2, abi: quoterAbi, functionName: "factory", blockNumber: block }));
const qw = await withBackoff(() => c.readContract({ address: ch.uniswap.v3QuoterV2, abi: quoterAbi, functionName: "WETH9", blockNumber: block }));
check("QuoterV2.factory() is the V3 factory", getAddress(qf) === getAddress(ch.uniswap.v3Factory), qf);
check("QuoterV2.WETH9() is the wrapped native", getAddress(qw) === getAddress(ch.wrappedNative.address), qw);
if (ch.uniswap.v4) {
  const pm = await withBackoff(() => c.readContract({ address: ch.uniswap.v4!.stateView, abi: parseAbi(["function poolManager() view returns (address)"]), functionName: "poolManager", blockNumber: block }));
  check("V4 StateView.poolManager() is the PoolManager", getAddress(pm) === getAddress(ch.uniswap.v4.poolManager), pm);
}
for (const t of [ch.quote, ch.wrappedNative]) {
  const { token } = await readToken(t.address, block, ch);
  check(`${t.symbol} symbol/decimals`, token.decimals === t.decimals && token.symbol.replace(/[^A-Z0-9]/gi, "").toUpperCase().startsWith(t.symbol.replace(/[^A-Z0-9]/gi, "").toUpperCase()), `${token.symbol}, ${token.decimals} decimals`);
}

if (tokenArg) {
  const token = getAddress(tokenArg.toLowerCase());
  const { token: t } = await readToken(token, block, ch);
  const size = parseUnitsStrict(sizeArg, t.decimals);
  console.log(`\nExit: ${sizeArg} ${t.symbol} (${token}) -> ${ch.quote.symbol} at block ${block}\n`);
  const routes = await tokenExitRoutes(token, block, ch);
  if (!routes.length) {
    console.log(`No official Uniswap V2/V3 route from ${t.symbol} to ${ch.quote.symbol}.`);
    failed++;
  } else {
    const quotes = [];
    for (const r of routes) quotes.push(await quoteRoute(r, size, block, ch));
    for (const q of quotes) console.log(`  ${q.ok ? formatUnits(q.amountOut, ch.quote.decimals).padStart(18) : "no quote".padStart(18)}  ${q.route.label}${q.ok ? "" : `  ${q.error}`}`);
    const ok = quotes.filter((q) => q.ok && q.amountOut > 0n).sort((a, b) => (b.amountOut > a.amountOut ? 1 : b.amountOut < a.amountOut ? -1 : 0));
    if (!ok.length) { console.log("\nNo route returned a quote."); failed++; }
    else {
      const best = ok[0];
      const sim = await simulateRoute(best.route, size, block, best, ch);
      check(`\nBest route simulated at block ${block}`, sim.status === "simulation-verified", `${best.route.label}: ${sim.status}${sim.reason ? `, ${sim.reason}` : ""}`);
      const calldata = encodeFunctionData({ abi: [{ type: "function", name: "exactInput", stateMutability: "payable", inputs: [{ type: "bytes" }, { type: "address" }, { type: "uint256" }, { type: "uint256" }], outputs: [] }] as const, functionName: "exactInput", args: [("0x" + "00".repeat(66)) as Hex, ch.quote.address, size, best.amountOut] });
      const gas = await estimateGas(sim.gasUsed ?? null, calldata, block, ch);
      console.log(`\n  You would receive  ${formatUnits(best.amountOut, ch.quote.decimals)} ${ch.quote.symbol}`);
      if (gas) console.log(`  Gas                ${gas.l2GasUnits} units${gas.l1GasUnits ? ` + ${gas.l1GasUnits} parent-chain` : ""} at ${gas.gasPriceWei} wei${gas.costUsdWad !== null ? ` ≈ $${Number(formatUnits(gas.costUsdWad, 18)).toFixed(6)}` : ""}`);
    }
  }
}

console.log(failed ? `\n${failed} check(s) failed.` : "\nAll checks passed.");
process.exit(failed ? 1 : 0);
