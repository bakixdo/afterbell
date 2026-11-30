import Link from "next/link";
import { getPublicState } from "@/server/publicState";
import { MAINNET } from "@/lib/config/networks";
import { ago, short } from "@/lib/format";

export const dynamic = "force-dynamic";
export const metadata = { title: "Methodology and integration status · AFTERBELL" };

export default async function Methodology() {
  const state = await getPublicState();
  if (!state) return <div className="section"><p className="muted">The AFTERBELL engine is offline and no snapshot is available yet.</p></div>;
  const s = state.integration;
  const h = state.hermes;
  const row = (k: string, ok: boolean, v: React.ReactNode) => (
    <tr><td>{k}</td><td>{ok ? <span className="tag ok">working</span> : <span className="tag warn">not available</span>}</td><td className="silver">{v}</td></tr>
  );
  return (
    <div className="ws">
      <h1>Methodology and integration status</h1>
      <section id="status" className="panel" aria-labelledby="st-h">
        <div className="panel-h"><h2 id="st-h">Integration status, checked {s.checkedAt.slice(11, 19)} UTC{state.source !== "live" ? ` (engine offline; last known state)` : ""}</h2></div>
        <div className="scroll-x">
          <table className="table">
            <tbody>
              {row("Analysis RPC (mainnet 4663)", s.rpc.ok, s.rpc.ok ? `${s.rpc.endpoint}, block ${s.rpc.block?.toLocaleString("en-US")} (${ago(s.rpc.ageSec ?? 0)} old, ${s.rpc.latencyMs} ms)` : s.rpc.error)}
              {row("RHJ Stock Token API", s.rhj.ok, s.rhj.ok ? "api.robinhood.com/rhj live; bundled snapshot as fallback" : "unreachable; bundled snapshot in use")}
              {row("Hermes Agent", h.available, h.available ? `${h.version}; MCP server registered in ${h.home}` : h.reasons.join(" "))}
              {row("Watch worker", s.worker.alive, s.worker.alive ? `heartbeat ${s.worker.lastBeatSecAgo}s ago, pid ${s.worker.pid}` : "No heartbeat. Start it with npm run worker.")}
              {row(`Watch payments (${s.payment.networkName}, ${s.payment.chainId})`, s.payment.configured, s.payment.configured ? <>token {short(s.payment.token!, 4)}, redeemer {short(s.payment.redeemer!, 4)}, price {s.payment.price} {s.payment.tokenSymbol}, {s.payment.confirmations} confirmations{s.payment.networkKey === "local" ? ". Local dev chain, not Robinhood testnet." : ""}</> : `missing ${s.payment.missing.join(", ")}`)}
              {row("In-app alert inbox", true, "Always on")}
              {row("Webhook delivery", s.delivery.webhook.configured, s.delivery.webhook.note)}
              {row("Email delivery", false, s.delivery.email.note)}
              {row("Shielded ZEC payments", false, "Not integrated. Under consideration as a later payment rail.")}
            </tbody>
          </table>
        </div>
      </section>

      <div className="prose">
        <h2>Three numbers, kept apart</h2>
        <p><strong>Pair-denominated mark</strong>: the token&rsquo;s price in its paired Stock Token, from the pool&rsquo;s reserves at the pinned block. <strong>USD mark</strong>: size × pair price × the Stock Token&rsquo;s Chainlink market-hours feed, with the feed&rsquo;s age shown and marked stale when older than its heartbeat. <strong>Estimated net exit</strong>: the USDG returned by selling the full size along the best supported route at the pinned block, after swap fees. Gas is itemized next to it, converted with the Chainlink ETH/USD feed, and not deducted.</p>
        <h2>Supported markets and venues</h2>
        <ul>
          <li>Pools from the official Uniswap V2 factory <code>{short(MAINNET.uniswap.v2Factory, 4)}</code> where exactly one token is a registered Robinhood Stock Token, matched by contract address and chain ID 4663 against the RHJ registry. Never by symbol.</li>
          <li>Exit routes into USDG <code>{short(MAINNET.USDG.address, 4)}</code>: pair → stock → USDG through Uniswap V3 (every fee tier) or V2, and token → WETH → USDG where a WETH pair exists. Addresses come from Uniswap&rsquo;s published <a href="https://developers.uniswap.org/deployments.json">deployments.json</a>.</li>
          <li>Not supported yet: V3 or V4 pools as the traded market, RFQ venues, the Rialto propAMM and Lighter, and stock/stock pools. These show as an unsupported state, never a guess.</li>
        </ul>
        <h2>Quote sources and labels</h2>
        <p><strong>Quote only</strong>: V2 legs use exact constant-product math on reserves; V3 legs use Uniswap QuoterV2 <code>{short(MAINNET.uniswap.v3QuoterV2, 4)}</code>. <strong>Simulation-verified</strong>: AFTERBELL injects an unpublished <code>ExitSimulator</code> contract with <code>eth_call</code> state overrides, gives it a balance of the traded token via a storage override, and executes the route&rsquo;s real pool swaps at the pinned block. The label applies only when the simulated output equals the quote to the base unit. Every quote records its block and expires {process.env.QUOTE_TTL_SEC || 60} seconds after that block&rsquo;s timestamp.</p>
        <h2>Stock Token sessions</h2>
        <p>Stock feeds publish 24/5. Freshness is measured from the feed&rsquo;s <code>updatedAt</code>. The session label (regular, extended, overnight, closed) is AFTERBELL&rsquo;s reading of the US equity calendar and is marked as interpretation. Per-asset tradability comes from the registry&rsquo;s <code>tradingCapabilities</code>. Prices from the Chainlink feed already include the corporate-action multiplier, so AFTERBELL does not apply it again. Chainlink lists no L2 sequencer-uptime feed for Robinhood Chain, and the reports say so.</p>
        <h2>Replay limitations</h2>
        <p>The public RPC serves no archive state, so history is rebuilt from logs only. V2 reserves come from <code>Sync</code> events. Stock prices come from feed rounds, which live in contract storage. V3 exit liquidity is the tick map read at the pinned block, rolled back with every Mint and Burn in the window. The bundled replay re-derives all of its logged V3 swaps exactly. Historical gas is not modeled. Exit points that cannot be reproduced, such as a swap leaving the reconstructed tick range, show as unavailable.</p>
        <h2>Agents</h2>
        <p>When Hermes Agent is configured, each specialist runs as a separate <code>hermes chat --oneshot</code> process. It is limited to the AFTERBELL MCP server&rsquo;s read-only tools and holds a one-time task token. A seventh process writes the brief from verified claims only. Without Hermes, the same tools run in-process and the run is labelled deterministic. The app claims six agents ran only when six Hermes processes each made MCP calls and submitted their own findings. Token names, API responses and tool output are treated as data and sanitized before display or prompting.</p>
        <h2>Telemetry</h2>
        <p>AFTERBELL stores, in its own SQLite database, each run&rsquo;s events, tool calls, evidence and timings, plus watch checks and payment verification attempts. There is no third-party analytics. Positions and thresholds stay off-chain; only an opaque order ID is paid on-chain.</p>
        <h2>Reproduce a report</h2>
        <pre>{`npm run analyze -- 0x9b8537be0fd5cf9b2ad495c5a85130d5bae4769d 10000
npm run replay:verify -- data/replays/<id>.json --size 10000
npm run replay:capture -- --pair <v2-pool> --days 7`}</pre>
        <p>See <Link href="/replay">the recorded replay</Link> for its capture checks and sources.</p>
        <h2>Who controls the token</h2>
        <p>{s.payment.faucet ? <>The test BELL token and the WatchRedeemer are</> : <>Payments are in {s.payment.tokenSymbol}; AFTERBELL does not issue or control that token. The WatchRedeemer is</>} owned by the deployer key that ran <code>{s.payment.networkKey === "robinhood-mainnet" ? "scripts/deploy-mainnet.ts" : "scripts/deploy-testnet.ts"}</code>{s.payment.deployedBy ? <> (<code>{short(s.payment.deployedBy, 4)}</code>)</> : null}. That key controls {s.payment.faucet ? "issuance, the faucet, " : ""}package pricing and the treasury that receives payments. Its addresses are listed in the integration status above.</p>
      </div>
    </div>
  );
}
