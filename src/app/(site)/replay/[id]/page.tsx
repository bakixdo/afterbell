import { notFound } from "next/navigation";
import { ReplayViewer, type ReplayPayload } from "@/components/ReplayViewer";
import { VerifyPanel } from "@/components/VerifyPanel";
import { replayView, DEFAULT_REPLAY_SIZE } from "@/server/replays";
import { isoShort, pct } from "@/lib/format";

export const dynamic = "force-dynamic";
export const metadata = { title: "Recorded mainnet replay · AFTERBELL" };

export default async function ReplayPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const v = replayView(id, DEFAULT_REPLAY_SIZE) as (ReplayPayload & { meta: ReplayPayload["meta"] & { v3: { pool: string; fee: number; ticks: number; coveredRange: [number, number]; mintsBurns: number; swaps: number }; counts: { syncs: number; swaps: number; mints: number; burns: number }; sources: { label: string; url: string }[]; feeds: { market: { name: string; proxy: string; rounds: number }; continuous: { name: string; proxy: string; rounds: number } | null } } }) | null;
  if (!v) notFound();
  const m = v.meta;
  return (
    <div className="ws">
      <h1>{m.market.traded.symbol}/{m.market.stock.symbol}: one recorded week</h1>
      <p className="silver" style={{ margin: 0, maxWidth: "70ch" }}>
        Recorded mainnet replay, captured {isoShort(Math.floor(Date.parse(m.capturedAt) / 1000))} at block {m.pinnedBlock.toLocaleString("en-US")}. It covers {isoShort(m.window.fromTs)} to {isoShort(m.window.toTs)}. Pair move {pct(v.summary.pairReturnPpm)}, USD mark {pct(v.summary.usdReturnPpm)}, estimated exit {pct(v.summary.exitReturnPpm)}. Coverage ends at the pinned block; nothing after it is shown.
      </p>
      <ReplayViewer initial={v} />
      <div className="grid-2">
        <section className="panel" aria-labelledby="how-h">
          <div className="panel-h"><h2 id="how-h">How each number was reproduced</h2></div>
          <div className="panel-b prose" style={{ maxWidth: "none" }}>
            <h3>Pair-denominated price</h3>
            <p>From every <code>Sync</code> log of the pool ({m.counts.syncs} in the window plus the last one before it). Exact reserves, no sampling.</p>
            <h3>USD mark</h3>
            <p>Size × pair price × {m.feeds.market.name} ({m.feeds.market.rounds} rounds read with <code>getRoundData</code>). Dashed where the feed is older than its heartbeat, as on weekends when US markets are closed.</p>
            <h3>Estimated exit</h3>
            <p>A hypothetical sale of the full size at each block: the V2 leg from exact reserves (0.30% fee), then the V3 leg ({m.v3.pool.slice(0, 10)}…, fee {m.v3.fee / 10000}%) simulated tick by tick. The V3 tick map was read once at the pinned block ({m.v3.ticks} initialized ticks) and rolled back with {m.v3.mintsBurns} Mint/Burn logs. As a check, {v.v3Reconstruction.exact} of {v.v3Reconstruction.checked} logged pool swaps are re-derived exactly from the rebuilt state.</p>
            <h3>Limits</h3>
            <p>Exit points are reproduced for {v.summary.exitCoverage.reproduced} of {v.points.length} timeline points{v.summary.exitCoverage.unavailable ? `; the other ${v.summary.exitCoverage.unavailable} are shown as unavailable` : ""}. Gas is not included historically. Session labels come from the US equity calendar and are an interpretation.</p>
            <h3>Capture checks</h3>
            <ul>{m.checks.map((c) => <li key={c.id}>{c.ok ? "Pass" : "Fail"}: {c.label}. <span className="dim">{c.detail}</span></li>)}</ul>
          </div>
        </section>
        <VerifyPanel f={{
          title: "Recorded mainnet replay",
          network: { name: "Robinhood Chain", chainId: 4663 },
          pinnedBlock: m.pinnedBlock, pinnedTimestamp: m.pinnedTimestamp,
          sources: m.sources,
          contracts: [
            { label: "Pool (Uniswap V2)", address: m.market.pair },
            { label: m.market.traded.symbol, address: m.market.traded.address },
            { label: `${m.market.stock.symbol} Stock Token`, address: m.market.stock.address },
            { label: `Exit pool (V3 ${m.v3.fee / 10000}%)`, address: m.v3.pool },
            { label: m.feeds.market.name, address: m.feeds.market.proxy },
            ...(m.feeds.continuous ? [{ label: m.feeds.continuous.name, address: m.feeds.continuous.proxy }] : []),
          ],
          txs: v.flow.slice(-3).reverse().map((f) => ({ label: `${f.kind} at block ${f.block}`, hash: f.tx })),
          inputs: [
            { label: "Window", value: `blocks ${m.window.fromBlock.toLocaleString("en-US")} to ${m.window.toBlock.toLocaleString("en-US")}` },
            { label: "Events", value: `${m.counts.swaps} swaps, ${m.counts.mints} mints, ${m.counts.burns} burns` },
            { label: "Default size", value: `${Number(v.sizeInput).toLocaleString("en-US")} ${m.market.traded.symbol}` },
          ],
          reproduce: `npm run replay:verify -- data/replays/${m.id}.json --size ${v.sizeInput}\n# re-capture (pins a new block):\nnpm run replay:capture -- --pair ${m.market.pair} --days 7`,
        }} />
      </div>
    </div>
  );
}
