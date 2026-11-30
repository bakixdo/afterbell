import Link from "next/link";
import type { MarketRow } from "@/server/markets";
import { addrUrl, short } from "@/lib/format";
import { formatPpmAsPercent, formatUnitsFixed } from "@/lib/math/units";
import { symbolCollision } from "@/lib/stock/registry";

function usdCompact(w: string | null) {
  if (!w) return "—";
  const n = Number(BigInt(w) / 10n ** 12n) / 1e6;
  return n >= 1000 ? "$" + n.toLocaleString("en-US", { maximumFractionDigits: 0 }) : "$" + n.toFixed(2);
}
function priceUsd(w: string | null) {
  if (!w) return "—";
  const n = Number(BigInt(w) / 10n ** 6n) / 1e12;
  if (n >= 1) return "$" + n.toFixed(4);
  if (n === 0) return "$0";
  const dec = Math.min(12, Math.max(4, 2 - Math.floor(Math.log10(n))));
  return "$" + n.toFixed(dec);
}

export function MarketsTable({ rows, analyzeHref = "/app/analyze" }: { rows: MarketRow[]; analyzeHref?: string }) {
  return (
    <div className="scroll-x">
      <table className="table">
        <thead>
          <tr><th>Market</th><th className="r">Liquidity</th><th className="r">Price</th><th className="r">In stock</th><th className="r">24h vs stock</th><th>Pool</th><th /></tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const ch = r.change24hPpm ? BigInt(r.change24hPpm) : null;
            const lookalike = symbolCollision(r.traded.symbol, r.traded.address);
            return (
              <tr key={r.pair}>
                <td>
                  <span style={{ fontWeight: 500 }}>{r.traded.symbol}</span><span className="dim"> / {r.stock.symbol}</span>
                  {lookalike && <span className="tag warn" style={{ marginLeft: 8 }} title={`Symbol matches ${lookalike}, different contract`}>look-alike</span>}
                  <div className="dim" style={{ fontSize: 12 }}>{r.traded.name}</div>
                </td>
                <td className="r num">{usdCompact(r.liquidityUsdWad)}</td>
                <td className="r num">{priceUsd(r.usdPriceWad)}</td>
                <td className="r num">{formatUnitsFixed(BigInt(r.pairPriceWad), 18, 8)}</td>
                <td className={`r num ${ch === null ? "dim" : ch > 0n ? "up" : ch < 0n ? "down" : ""}`}>{ch === null ? "—" : `${ch > 0n ? "▲" : ch < 0n ? "▼" : ""} ${formatPpmAsPercent(ch < 0n ? -ch : ch).replace("+", "")}`}</td>
                <td><a className="addr" href={addrUrl(r.pair)} target="_blank" rel="noreferrer">{short(r.pair, 4)}</a></td>
                <td><Link className="pill sm" href={`${analyzeHref}?address=${r.pair}&size=10000`}>Analyze</Link></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
