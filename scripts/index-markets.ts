/**
 * Index every Uniswap V2 pool on Robinhood Chain (official factory) that pairs a
 * token with a registered Robinhood Stock Token. Output: data/markets/v2-stock-pairs.json
 *   npm run markets:index
 */
import "./load-env";
import { writeFileSync, mkdirSync } from "node:fs";
import { getAddress } from "viem";
import { getLogsChunked, latestBlockNumber } from "@/lib/chain/rpc";
import { MAINNET } from "@/lib/config/networks";
import { stockRegistry } from "@/lib/stock/registry";

const head = await latestBlockNumber();
const reg = await stockRegistry();
const logs = await getLogsChunked({ address: MAINNET.uniswap.v2Factory, topics: ["0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9"] }, 0, head);
const pairs = [];
for (const l of logs) {
  const t0 = getAddress("0x" + l.topics[1].slice(26)), t1 = getAddress("0x" + l.topics[2].slice(26));
  const s0 = reg.map.get(t0.toLowerCase()), s1 = reg.map.get(t1.toLowerCase());
  if (!s0 === !s1) continue; // exactly one Stock Token
  const usdgOrWeth = [MAINNET.USDG.address, MAINNET.WETH.address].map((a) => a.toLowerCase());
  const traded = s0 ? t1 : t0;
  if (usdgOrWeth.includes(traded.toLowerCase())) continue; // direct stock/USDG or stock/WETH, not a paired token
  pairs.push({ pair: getAddress("0x" + l.data.slice(26, 66)), token0: t0, token1: t1, traded, stock: (s0 ?? s1)!.address, stockSymbol: (s0 ?? s1)!.symbol, createdBlock: l.blockNumber, createdTx: l.transactionHash });
}
mkdirSync("data/markets", { recursive: true });
writeFileSync("data/markets/v2-stock-pairs.json", JSON.stringify({ source: "UniswapV2Factory PairCreated logs on chain 4663", factory: MAINNET.uniswap.v2Factory, indexedAt: new Date().toISOString(), headBlock: head, totalPairsScanned: logs.length, pairs }, null, 1));
console.log(`scanned ${logs.length} pairs, ${pairs.length} token/Stock Token pools`);
