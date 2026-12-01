import Link from "next/link";
import { getPublicState } from "@/server/publicState";
import { SITE } from "@/lib/site";
import { MAINNET } from "@/lib/config/networks";
import { CopyCA } from "@/components/CopyCA";
import { DocsToc } from "@/components/DocsToc";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Docs · AFTERBELL",
  description: "How AFTERBELL works: the six agents, the exit engine, the Verifier, replay, watches, payments, networks, security and the $AFTERBELL token.",
};

const SECTIONS: [string, string][] = [
  ["overview", "Overview"], ["quickstart", "Quickstart"], ["how-a-run-works", "How a run works"], ["agents", "The six agents"],
  ["agents-and-code", "Agents vs. code"], ["exit-engine", "The exit engine"], ["verifier", "The Verifier"], ["reading-a-report", "Reading a report"],
  ["replay", "Replay"], ["watches", "Watches and alerts"], ["payments", "Payments and the contract"], ["networks", "Networks and data sources"],
  ["security", "Security and privacy"], ["token", "The $AFTERBELL token"], ["limitations", "Limitations"], ["roadmap", "Roadmap"], ["glossary", "Glossary"],
];

const AGENTS = [
  { n: "Pair", c: "#8fb7ff", does: "Resolves the address you paste to a supported Uniswap V2 pool, the traded token, its paired Robinhood Stock Token and the quote asset, all by contract address and chain ID.", reads: "UniswapV2Factory.getPair, pool reserves, the RHJ Stock Token registry" },
  { n: "Stock", c: "#7ee2b8", does: "Reads the paired Stock Token's reference price from Chainlink's Robinhood feeds, with each reading's age, and interprets the US market session.", reads: "Chainlink latestRoundData (24/5 and 24/7 feeds), RHJ asset data" },
  { n: "Flow", c: "#c9a7ff", does: "Accounts for what moved in the pool over the last 24 hours: swaps, buys and sells, the largest moves with transaction links, and liquidity changes.", reads: "eth_getLogs for Swap, Sync, Mint and Burn" },
  { n: "Exit", c: "#d8b66e", does: "Quotes every supported route into USDG for your exact size, picks the best, and simulates it at the pinned block. Fees and gas are itemized.", reads: "Exact V2 math, Uniswap QuoterV2, eth_call with state overrides" },
  { n: "Replay", c: "#7fd6e8", does: "Builds a timeline of the last 24 hours from timestamped on-chain observations and says exactly where its coverage ends.", reads: "Pool logs and contract storage" },
  { n: "Verifier", c: "#f0f0f2", does: "Cross-checks the other five: identity, provenance, timestamps, simulation status and arithmetic. Failures are published, never hidden.", reads: "The other five agents' outputs and evidence" },
];

const MCP_TOOLS: [string, string][] = [
  ["afterbell_begin_task", "Gives an agent its role and the typed outputs of the agents it depends on."],
  ["afterbell_run_specialist", "Runs the agent's deterministic chain reads at the pinned block and returns evidence."],
  ["afterbell_submit_findings", "Accepts the agent's findings; every fact must cite evidence IDs."],
  ["afterbell_submit_brief", "Accepts the written brief; every factual sentence must cite verified claims."],
  ["afterbell_resolve_market", "Resolves a token or pool to a supported market."],
  ["afterbell_exit_quote", "Quotes and simulates an exit into USDG."],
  ["afterbell_get_report", "Reads a published report."],
];

export default async function DocsPage() {
  const state = await getPublicState();
  const pay = state?.integration.payment ?? null;
  const checks = state?.latestRun?.report.verification?.checks ?? [];
  const explorer = SITE.explorer;
  const contract = pay?.networkKey === "robinhood-mainnet" && pay.configured ? pay : null;
  const cadenceMin = pay ? Math.max(1, Math.round(pay.cadenceSec / 60)) : 5;
  const ext = (href: string, label: string) => <a href={href} target="_blank" rel="noreferrer">{label}</a>;
  const addr = (a: string) => <a className="addr" href={`${explorer}/address/${a}`} target="_blank" rel="noreferrer">{a}</a>;

  return (
    <div className="docs">
      <DocsToc sections={SECTIONS} />
      <article className="docs-body">
        <header className="docs-hero">
          <p className="docs-kicker">Documentation</p>
          <h1>AFTERBELL docs</h1>
          <p className="docs-lede">Everything about how AFTERBELL works: the six agents, the exit engine, the Verifier, replay, watches, payments and the trust model.</p>
        </header>

        <section id="overview">
          <h2>Overview</h2>
          <p>AFTERBELL answers one question for Robinhood Chain traders: <strong>if I sell this position right now, how much USDG do I actually get?</strong></p>
          <p>Your wallet shows a <em>mark</em>, a price multiplied by your balance. What the market pays is the <em>exit</em>: what the pools return after fees, price impact and stale prices. On thin pools paired with Robinhood Stock Tokens the two can be far apart, and wallets don&apos;t show the gap.</p>
          <p>You paste a token (or its pool) and a position size. Six AI agents investigate one pinned mainnet block, deterministic code quotes and simulates every supported route, a Verifier checks the result, and you get one number: the real exit, with every claim linked to on-chain evidence.</p>
          <div className="docs-cards">
            <div><b>The exit</b><span>USDG you would receive selling your full size on the best supported route, simulated against the real pools.</span></div>
            <div><b>The mark</b><span>Your size × the pool price × the Stock Token&apos;s Chainlink reference price, labelled stale when the feed is old.</span></div>
            <div><b>The proof</b><span>The pinned block, the contracts read and the transactions involved, all linked to the explorer.</span></div>
          </div>
        </section>

        <section id="quickstart">
          <h2>Quickstart</h2>
          <ol className="docs-steps">
            <li><b>Open the app.</b> Go to <Link href="/app">app.afterbellagents.xyz</Link> and log in with email or a wallet (via Privy).</li>
            <li><b>Paste a token or pool.</b> Any token paired with a Robinhood Stock Token in a Uniswap V2 pool on Robinhood Chain, or the pool address itself.</li>
            <li><b>Enter your size</b> in the token&apos;s units, e.g. <code>10000</code>.</li>
            <li><b>Run the agents.</b> A full six-agent run takes about three minutes. You watch each agent start and finish live.</li>
            <li><b>Read the result.</b> The headline is your exit in USDG, with the route, gas and validity. Below it: the agents&apos; findings, the routes, the Verifier&apos;s checks and the written brief.</li>
          </ol>
          <p>No wallet approval is ever needed to analyze. AFTERBELL only reads the chain.</p>
        </section>

        <section id="how-a-run-works">
          <h2>How a run works</h2>
          <ol className="docs-steps">
            <li><b>Pin a block.</b> The run picks a recent Robinhood Chain mainnet block. Every read uses that block, so the report is internally consistent and reproducible.</li>
            <li><b>Resolve the market</b> (Pair agent). The address becomes a pool, a traded token, a Stock Token and USDG, matched by contract address and chain ID, never by symbol.</li>
            <li><b>Investigate in parallel.</b> Stock, Flow, Exit and Replay run at the same time, each as its own Hermes Agent process.</li>
            <li><b>Verify.</b> The Verifier checks the other five. If the pinned quote has aged past its validity window, the exit is re-quoted at a fresh block and any drift is disclosed.</li>
            <li><b>Write the brief.</b> A brief is written only from verified claims; every factual sentence cites them.</li>
            <li><b>Publish.</b> The report is saved with its evidence. When you open it later, the page fetches a live quote so the number you act on is current.</li>
          </ol>
        </section>

        <section id="agents">
          <h2>The six agents</h2>
          <p>Each specialist runs as its own <strong>Hermes Agent</strong> process (by Nous Research) on <strong>Claude Opus 5.5</strong>, and works through AFTERBELL&apos;s tools over MCP. A run only says &ldquo;six agents ran&rdquo; when all six processes were actually recorded.</p>
          <div className="docs-agents">
            {AGENTS.map((a) => (
              <div key={a.n} className="docs-agent">
                <h3><i style={{ background: a.c }} />{a.n}</h3>
                <p>{a.does}</p>
                <p className="docs-reads"><span>Reads</span>{a.reads}</p>
              </div>
            ))}
          </div>
          <p>Pair runs first. Stock, Flow, Exit and Replay run in parallel once the market is known. The Verifier runs last.</p>
        </section>

        <section id="agents-and-code">
          <h2>Agents vs. code</h2>
          <p>The most important rule in AFTERBELL: <strong>agents never compute numbers.</strong></p>
          <ul>
            <li>Prices, routes, quotes, simulation and arithmetic are deterministic code, using exact integer math on token base units.</li>
            <li>Agents call that code through tools, read the results, reason about them, and write findings.</li>
            <li>Every factual statement must cite evidence IDs that exist. Findings that cite nothing, or cite evidence that doesn&apos;t exist, are rejected.</li>
            <li>Interpretations are allowed but labelled as interpretations, so you can tell fact from opinion.</li>
          </ul>
          <h3>The MCP tools</h3>
          <table className="docs-table"><tbody>
            {MCP_TOOLS.map(([n, d]) => <tr key={n}><td><code>{n}</code></td><td>{d}</td></tr>)}
          </tbody></table>
        </section>

        <section id="exit-engine">
          <h2>The exit engine</h2>
          <h3>Supported markets</h3>
          <p>Tokens on Robinhood Chain paired with a registered Robinhood Stock Token in a Uniswap V2 pool, exiting to USDG ({addr(MAINNET.USDG.address)}).</p>
          <h3>Routes</h3>
          <ul>
            <li><b>Pair → Stock Token → USDG (Uniswap V3)</b> at the 0.01%, 0.05%, 0.3% and 1% fee tiers, wherever a pool exists.</li>
            <li><b>Pair → Stock Token → USDG (Uniswap V2).</b></li>
            <li><b>Token → WETH (V2) → USDG (V3)</b>, when the token also has a WETH pool.</li>
          </ul>
          <h3>Quoting and simulation</h3>
          <ul>
            <li>V2 legs use exact constant-product math (x·y=k, 0.30% fee) from the pool&apos;s reserves.</li>
            <li>V3 legs are quoted through Uniswap&apos;s QuoterV2.</li>
            <li>The best route is then <b>simulated</b> with <code>eth_call</code> and state overrides at the pinned block. Nothing is sent on-chain. A route is &ldquo;simulation-verified&rdquo; only when the simulation reproduces the quote.</li>
            <li>Gas is estimated and itemized separately, never hidden in the number.</li>
          </ul>
          <h3>Validity and live quotes</h3>
          <p>A quote is valid for 60 seconds after its block. Pools move, so when you open a report whose quote has expired, the page re-runs the same route search and simulation at the latest block and shows it as a <b>live quote</b>. The agents&apos; verified figure stays visible underneath. The report itself is never changed.</p>
        </section>

        <section id="verifier">
          <h2>The Verifier</h2>
          <p>The Verifier is a separate step that re-checks everything before a report is published, using code, not opinion. Its checks fall into five groups:</p>
          <ul>
            <li><b>Identity:</b> the pool comes from the official factory; the Stock Token and USDG are matched by contract address; lookalike tokens are flagged.</li>
            <li><b>Provenance:</b> every fact cites existing evidence; all evidence is from chain 4663; nothing is from after the pinned block.</li>
            <li><b>Time:</b> feed readings are not newer than the block; a stale quote is re-quoted at a fresh block, with drift disclosed.</li>
            <li><b>Simulation:</b> the best route&apos;s output reproduces in a fixed-block simulation.</li>
            <li><b>Arithmetic:</b> pair price recomputed from reserves; the V2 leg recomputed with x·y=k; the route size equals your size; the USD mark recomputed.</li>
          </ul>
          <p>If a check fails, the report says so, as an <em>inconsistency</em> or a disclosed <em>gap</em>. Nothing is hidden.</p>
          {checks.length > 0 && (
            <details className="docs-details">
              <summary>The {checks.length} checks from the latest public run</summary>
              <table className="docs-table"><tbody>{checks.map((c) => <tr key={c.id}><td className={c.ok ? "gain" : "err"}>{c.ok ? "pass" : "fail"}</td><td>{c.label}</td></tr>)}</tbody></table>
            </details>
          )}
        </section>

        <section id="reading-a-report">
          <h2>Reading a report</h2>
          <table className="docs-table"><tbody>
            <tr><td><b>Estimated net exit</b></td><td>USDG for your full size on the best route. Tagged <em>Simulation-verified</em> or <em>Quote only</em>, with its block and validity, or <em>Live quote</em> when refreshed.</td></tr>
            <tr><td><b>USD mark</b></td><td>Size × pool price × the Stock Token&apos;s Chainlink price. Labelled stale when the feed is old, for example outside US market hours.</td></tr>
            <tr><td><b>Exit vs. mark</b></td><td>How far the real exit sits below or above the mark: fees, price impact and the mark&apos;s age.</td></tr>
            <tr><td><b>Specialists</b></td><td>Each agent&apos;s status, timing and findings, with links to their evidence.</td></tr>
            <tr><td><b>Routes</b></td><td>Every route that was quoted, its output, and why any failed.</td></tr>
            <tr><td><b>Verifier</b></td><td>Every check with pass or fail and its detail.</td></tr>
            <tr><td><b>Brief</b></td><td>A short written summary built only from verified claims, with interpretations marked.</td></tr>
          </tbody></table>
        </section>

        <section id="replay">
          <h2>Replay</h2>
          <p>Replay rebuilds a token&apos;s history from on-chain logs and contract storage, including Uniswap V3 tick state rolled back from the pinned block. It doesn&apos;t need an archive node.</p>
          <ul>
            <li>Every logged pool swap is re-derived <b>exactly</b>, to the wei, as proof that the reconstruction is right.</li>
            <li>You see the pair price, the stock&apos;s reference price and what you could have exited for at every point.</li>
            <li>Where history can&apos;t be reproduced, the point is shown as unavailable, not guessed.</li>
          </ul>
          <p>A recorded week ships as a data file anyone can re-derive offline. See it on the {<Link href="/replay">replay page</Link>}.</p>
        </section>

        <section id="watches">
          <h2>Watches and alerts</h2>
          <p>A watch keeps checking your exit after you leave.</p>
          <ol className="docs-steps">
            <li>Choose a token or pool, your size and a floor in USDG.</li>
            <li>Review the exact payment and approve it (see Payments below).</li>
            <li>For {pay?.watchDays ?? 7} days, AFTERBELL re-quotes your exit about every {cadenceMin} minute{cadenceMin === 1 ? "" : "s"} with deterministic code.</li>
            <li>If it falls below your floor, an alert lands in your inbox with the block, the quote and its evidence, and the full specialist team re-investigates.</li>
          </ol>
        </section>

        <section id="payments">
          <h2>Payments and the contract</h2>
          {contract ? (
            <>
              <p>Watches cost <b>{contract.price} {contract.tokenSymbol}</b> on Robinhood Chain mainnet, paid through the AFTERBELL WatchRedeemer contract:</p>
              <table className="docs-table"><tbody>
                <tr><td>Contract</td><td>{addr(contract.redeemer!)}</td></tr>
                <tr><td>Payment token</td><td>{contract.tokenSymbol} {addr(contract.token!)}</td></tr>
                <tr><td>Recipient (treasury)</td><td>{addr(contract.treasury!)}</td></tr>
                {contract.sourceVerification && <tr><td>Source code</td><td>{ext(contract.sourceVerification.url, `Verified on ${contract.sourceVerification.service === "sourcify" ? "Sourcify" : contract.sourceVerification.service}`)} ({contract.sourceVerification.match.replace("_", " ")})</td></tr>}
              </tbody></table>
            </>
          ) : <p>Watch payments are paid through the AFTERBELL WatchRedeemer contract. Its address is shown in the app before you pay.</p>}
          <h3>How paying works</h3>
          <ul>
            <li>You sign a <b>permit</b> for exactly the watch price, then send one transaction. There is no open-ended approval on any token.</li>
            <li>The contract moves exactly that amount from your wallet straight to the treasury, once per order. It holds no funds.</li>
            <li>The server confirms the payment on-chain before activating the watch. Paying the same order twice is rejected.</li>
          </ul>
          <h3>What the owner can and can&apos;t do</h3>
          <ul>
            <li>The owner wallet can change the watch price and the treasury address.</li>
            <li>A price change makes older unpaid orders fail rather than overcharge.</li>
            <li>The owner cannot move your funds, and the contract cannot touch any token other than the one you permit, for the exact amount.</li>
          </ul>
          <p>The contract has not had a third-party audit yet. It is under 100 lines, built on OpenZeppelin, with its own test suite, and its source is public.</p>
        </section>

        <section id="networks">
          <h2>Networks and data sources</h2>
          <table className="docs-table"><tbody>
            <tr><td>Analysis</td><td>Robinhood Chain mainnet, chain ID 4663, read-only: full six-agent reports.</td></tr>
            <tr><td>Elysium</td><td>Live: the exit engine on Elysium (Kinetiq), chain ID 99901, read-only. Any token into USDC across the official Uniswap V2, V3 and V4 deployments, best route executed at a pinned block, hooked pools flagged. <Link href="/elysium">Open the Elysium exit checker</Link>. The other agents follow.</td></tr>
            <tr><td>Payments</td><td>{pay ? `${pay.networkName}, chain ID ${pay.chainId}, in ${pay.tokenSymbol}` : "Shown in the app before you pay"}.</td></tr>
            <tr><td>Chain data</td><td>Robinhood Chain RPC ({ext("https://docs.robinhood.com/chain/connecting/", "docs")}).</td></tr>
            <tr><td>Stock prices</td><td>{ext("https://docs.chain.link/data-feeds/tokenized-equity-feeds/robinhood", "Chainlink Robinhood feeds")} (24/5 and 24/7).</td></tr>
            <tr><td>Stock Token registry</td><td>{ext("https://api.robinhood.com/rhj/assets", "Robinhood RHJ assets")}.</td></tr>
            <tr><td>DEX contracts</td><td>{ext("https://developers.uniswap.org/deployments.json", "Uniswap deployments")} (V2 factory, V3 factory, QuoterV2).</td></tr>
            <tr><td>Explorer</td><td>{ext(explorer, "Robinhood Chain Blockscout")}; {ext("https://elysium.kinetiq.xyz/explorer", "Elysium explorer")}.</td></tr>
            <tr><td>Elysium contracts</td><td>{ext("https://github.com/Uniswap/sdks/pull/782", "Uniswap deployments for chain 99901")} (V2 and V3 factories, QuoterV2, V4 PoolManager, StateView, V4Quoter), each verified onchain; USDC and WHYPE read onchain.</td></tr>
          </tbody></table>
        </section>

        <section id="security">
          <h2>Security and privacy</h2>
          <ul>
            <li><b>Read-only analysis.</b> Analysing a token never asks your wallet to approve or move anything.</li>
            <li><b>No custody.</b> AFTERBELL never holds your funds. Watch payments go from your wallet straight to the treasury.</li>
            <li><b>Login.</b> Email or wallet via Privy. The server verifies Privy&apos;s signed tokens, then issues its own secure, HTTP-only session.</li>
            <li><b>Assets matched by address.</b> Tokens are always matched by contract address and chain ID, never by name or ticker, so lookalikes can&apos;t slip in.</li>
            <li><b>Public data only.</b> The public site shows run results and system status, never who ran an analysis or anything about our servers.</li>
          </ul>
        </section>

        <section id="token">
          <h2>The $AFTERBELL token</h2>
          <p>$AFTERBELL is the community token of AFTERBELL on Robinhood Chain.</p>
          <div className="docs-ca"><span>Contract address</span><CopyCA full /></div>
          <ul>
            <li>Network: Robinhood Chain mainnet (4663). {ext(`${explorer}/token/${SITE.token.ca}`, "View on the explorer")}.</li>
            <li>There is only one $AFTERBELL: the address above. Any other token using the name is not ours.</li>
            <li>You don&apos;t need the token to use AFTERBELL. Watches are paid in USDG.</li>
          </ul>
          <p className="docs-note">Nothing on this site is financial advice. Do your own research.</p>
        </section>

        <section id="limitations">
          <h2>Limitations</h2>
          <ul>
            <li>Only markets paired with a registered Robinhood Stock Token in a Uniswap V2 pool are supported today.</li>
            <li>The exit is a verified estimate at a specific block, not a guaranteed fill. Prices and liquidity move.</li>
            <li>A route that is quoted but can&apos;t be simulated is marked <em>Quote only</em>.</li>
            <li>The public RPC has no archive state, so history uses logs and storage. Points that can&apos;t be reproduced are shown as unavailable.</li>
            <li>Alerts arrive in the app&apos;s inbox. Email delivery is not available yet.</li>
          </ul>
        </section>

        <section id="roadmap">
          <h2>Roadmap</h2>
          <table className="docs-table"><tbody>
            <tr><td><b className="gain">Now</b></td><td>Six-agent exit analysis, the Verifier with fresh re-quotes, replay from chain data, watches and in-app alerts paid in USDG.</td></tr>
            <tr><td><b className="brass-t">Next</b></td><td>More venues (Uniswap V4 pools, aggregator routes), deeper history with an archive RPC, email and webhook alerts.</td></tr>
            <tr><td><b>Later</b></td><td>Scaling out (Postgres and multiple workers), a third-party audit of the payment contract with a multisig owner, and more Robinhood Chain markets as new Stock Token pools appear.</td></tr>
          </tbody></table>
          <p>No dates we can&apos;t keep. Every shipped piece gets a public build log on {ext(SITE.xUrl, "X")}.</p>
        </section>

        <section id="glossary">
          <h2>Glossary</h2>
          <dl className="docs-gloss">
            <dt>Exit</dt><dd>The USDG you would receive selling your full size now on the best supported route.</dd>
            <dt>Mark</dt><dd>A position&apos;s value at the current price, ignoring fees and price impact.</dd>
            <dt>Pinned block</dt><dd>The single block every read in a run uses.</dd>
            <dt>Price impact</dt><dd>How much your own sale moves the pool price against you.</dd>
            <dt>Robinhood Stock Token</dt><dd>A tokenized stock on Robinhood Chain, priced by Chainlink feeds.</dd>
            <dt>Simulation-verified</dt><dd>The quoted route was reproduced in a fixed-block <code>eth_call</code> simulation.</dd>
            <dt>Evidence</dt><dd>A recorded on-chain read (block, contract, method, result) that a fact must cite.</dd>
            <dt>Hermes Agent</dt><dd>The open agent framework by Nous Research that runs each AFTERBELL specialist.</dd>
            <dt>MCP</dt><dd>Model Context Protocol, the interface agents use to call AFTERBELL&apos;s tools.</dd>
            <dt>Permit</dt><dd>A signature allowing a contract to take an exact token amount, instead of an open-ended approval.</dd>
            <dt>USDG</dt><dd>Global Dollar, the stablecoin AFTERBELL quotes exits in and accepts for watches.</dd>
          </dl>
        </section>
      </article>
    </div>
  );
}
