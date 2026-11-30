import { marketsSnapshot } from "@/server/markets";
import { MarketsTable } from "./MarketsTable";
import { isoShort } from "@/lib/format";

export async function MarketsPage({ analyzeHref }: { analyzeHref: string }) {
  const m = await marketsSnapshot();
  return (
    <div style={{ display: "grid", gap: 20 }}>
      <div>
        <h1 style={{ fontSize: "clamp(30px,4vw,48px)", letterSpacing: "-0.04em", fontWeight: 500, margin: 0 }}>Markets<span style={{ color: "#74747c" }}> paired with Stock Tokens</span></h1>
        <p className="muted" style={{ margin: "10px 0 0", maxWidth: "62ch" }}>Every funded Uniswap V2 pool on Robinhood Chain that pairs a token with a registered Robinhood Stock Token. Reserves are read live; liquidity uses each Stock Token&rsquo;s Chainlink feed. Look-alike symbols are flagged because identity is by contract address.</p>
      </div>
      {m && (
        <>
          <div className="stat-row">
            <div className="stat"><div className="v">{m.pools}</div><div className="k">Funded pools</div></div>
            <div className="stat"><div className="v">{m.stocksCovered}</div><div className="k">Stock Tokens</div></div>
            <div className="stat"><div className="v">{m.totalPairsScanned.toLocaleString("en-US")}</div><div className="k">V2 pairs scanned</div></div>
            <div className="stat"><div className="v">{m.block.toLocaleString("en-US")}</div><div className="k">Read at block · {isoShort(m.blockTimestamp).slice(11)}</div></div>
          </div>
          <div className="panel"><MarketsTable rows={m.rows} analyzeHref={analyzeHref} /></div>
        </>
      )}
    </div>
  );
}
