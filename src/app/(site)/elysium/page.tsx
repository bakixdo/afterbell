import Link from "next/link";
import { ChainExitChecker } from "@/components/ChainExitChecker";
import { CHAINS } from "@/lib/config/chains";

export const metadata = {
  title: "Elysium exit checker · AFTERBELL",
  description: "Live on Elysium: paste any token and a size, and AFTERBELL quotes every official Uniswap V2, V3 and V4 route into USDC at one block and executes the best one.",
};

export default function ElysiumPage() {
  const e = CHAINS.elysium;
  return (
    <div className="ws cx-page">
      <div className="docs-kicker">Live on Elysium · chain {e.chainId}</div>
      <h1>What would you get if you sold, on Elysium?</h1>
      <p className="docs-lede">
        AFTERBELL&apos;s exit engine now reads Elysium. Paste a token and a size. It quotes every official Uniswap V2, V3 and V4 route into {e.quote.symbol} at one
        block, executes the best one against real pool state, and prices the gas. Read-only: nothing is signed or sent.
      </p>
      <ChainExitChecker chain="elysium" example={{ address: e.wrappedNative.address, size: "10", label: `10 ${e.wrappedNative.symbol} → ${e.quote.symbol}` }} />
      <section className="cx-about" aria-labelledby="cx-how">
        <h2 id="cx-how">How it works on Elysium</h2>
        <ul>
          <li><b>Official pools only.</b> Uniswap V2 and V3 factories and the V4 PoolManager at the addresses Uniswap publishes for chain {e.chainId}, each checked onchain.</li>
          <li><b>Uniswap V4 first-class.</b> On Elysium most liquidity sits in V4 pools, often paired with native HYPE. Pools are found from the PoolManager&apos;s own Initialize events, and their IDs must match.</li>
          <li><b>Executed, not estimated.</b> The best route runs inside the real pools at the pinned block (V4 through the official V4Quoter), and the result has to equal the quote.</li>
          <li><b>Hooks are flagged.</b> A V4 pool with a hook runs custom code. Its effect is in the number, and the page tells you when your route uses one.</li>
          <li><b>Too big is said plainly.</b> If a pool runs out of liquidity before your full size is sold, you see that instead of a made-up number.</li>
        </ul>
        <p className="dim">
          Full six-agent reports (Pair, Stock, Flow, Exit, Replay, Verifier) run on Robinhood Chain today; on Elysium the exit engine is live first and the other agents follow.
          The code is public on <a href="https://github.com/bakixdo/afterbell" target="_blank" rel="noreferrer">GitHub</a>. <Link href="/docs#networks">Networks in the docs</Link>.
        </p>
      </section>
    </div>
  );
}
