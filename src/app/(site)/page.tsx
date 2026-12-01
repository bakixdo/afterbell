import Link from "next/link";
import { HeroRun, type HeroRunData } from "@/components/HeroRun";
import { HeroField } from "@/components/HeroField";
import { ReplayViewer, type ReplayPayload } from "@/components/ReplayViewer";
import { VerifyPanel } from "@/components/VerifyPanel";
import { ProofStrip, type ProofFacts } from "@/components/ProofStrip";
import { Faq } from "@/components/Faq";
import { getPublicState } from "@/server/publicState";
import { AgentGantt } from "@/components/AgentGantt";
import { MarketsTable } from "@/components/MarketsTable";
import { Mark } from "@/components/Mark";
import { IconBolt, IconClock, IconLock, IconWatch, IconChain, SPECIALIST_COLOR, SPECIALIST_ICON, XLogo } from "@/components/icons";
import { replayIndex, replayView, DEFAULT_REPLAY_SIZE } from "@/server/replays";
import { runVerifyFacts } from "@/server/publicRuns";
import { marketsSnapshot } from "@/server/markets";
import { SPECIALISTS, SPECIALIST_META } from "@/lib/agents/types";
import { pct, tok, usdg, usdWad, utc } from "@/lib/format";
import { SITE } from "@/lib/site";

export const dynamic = "force-dynamic";

const MCP_TOOLS = [
  ["afterbell_begin_task", "Role + typed upstream inputs"],
  ["afterbell_run_specialist", "Deterministic chain reads at the pinned block"],
  ["afterbell_submit_findings", "Facts must cite ev_ evidence ids"],
  ["afterbell_submit_brief", "Fact sentences must cite verified claims"],
  ["afterbell_resolve_market", "Token or pool → supported market"],
  ["afterbell_exit_quote", "Quote + fixed-block simulation into USDG"],
  ["afterbell_get_report", "Read a published report"],
];

export default async function Home() {
  const [markets, state] = await Promise.all([marketsSnapshot(), getPublicState()]);
  const idx = replayIndex()[0];
  const view = idx ? (replayView(idx.id, DEFAULT_REPLAY_SIZE) as ReplayPayload) : null;
  // Engine-backed data (database, worker, Hermes): local on the engine, fetched from it on the public site.
  const pub = state?.latestRun ?? null;
  const hs = { version: state?.hermes.version ?? null };
  const pc = state?.integration.payment ?? null;
  const six = state?.sixHermes?.ok ?? false;
  const model = pub?.run.model ?? null;
  const modelName = model === "claude-opus-5-5" ? "Claude Opus 5.5" : model;
  const checks = pub?.report.verification?.checks ?? [];
  const proof: ProofFacts = {
    chain: { id: 4663, name: "Robinhood Chain", explorer: SITE.explorer, block: markets?.block ?? null },
    contract: pc?.configured && pc.redeemer && pc.networkKey === "robinhood-mainnet"
      ? { address: pc.redeemer, network: "Robinhood Chain mainnet", chainId: pc.chainId, explorer: pc.explorer, token: pc.tokenSymbol, price: pc.price, verifiedUrl: pc.sourceVerification?.url ?? null, match: pc.sourceVerification?.match ?? null }
      : null,
    run: pub ? { id: pub.run.id, sixAgents: six, model: modelName, passed: checks.filter((c) => c.ok).length, total: checks.length, block: pub.report.headline.requote?.block ?? pub.report.pinned.block, exitUsdg: pub.report.headline.netExitUsdg ? usdg(pub.report.headline.netExitUsdg) : null } : null,
    githubUrl: SITE.githubUrl,
    engine: { online: state?.engineOnline ?? false, asOf: state?.generatedAt ?? null },
  };
  const onMainnet = !!pc && pc.networkKey === "robinhood-mainnet" && pc.configured;
  const faq = [
    { q: "What does AFTERBELL do?", a: "You paste a Robinhood Chain token (or its Uniswap pool) and your position size. AFTERBELL pins one mainnet block, reads the pool, the paired Stock Token and its Chainlink feed, quotes every supported route into USDG, simulates the best one against the real pools, and reports the USDG you could actually receive, next to the paper value." },
    { q: "Do six AI agents really run?", a: six ? `Yes. Each of the six specialists (Pair, Stock, Flow, Exit, Replay, Verifier) runs as its own Hermes Agent process${modelName ? ` on ${modelName}` : ""}, calling AFTERBELL tools that read the chain. The latest public run recorded all six processes and passed ${checks.filter((c) => c.ok).length} of ${checks.length} verifier checks. Agents never compute numbers themselves: prices, routes and arithmetic are deterministic code, and every factual sentence must cite on-chain evidence.` : "The six specialists run as separate Hermes Agent processes when an AI model is configured. When they are not available, runs are clearly labelled as deterministic, and the site does not claim that six agents ran." },
    { q: "Which chains does AFTERBELL support?", a: "Robinhood Chain (chain 4663) runs the full six-agent reports. AFTERBELL is now live on Elysium (chain 99901) with the exit engine: paste any Elysium token at afterbellagents.xyz/elysium and it quotes every official Uniswap V2, V3 and V4 route into USDC at one block, executes the best one against real pool state, and flags pools with hooks. The other agents follow on Elysium. Watch payments stay on Robinhood Chain." },
    { q: "How can I check a number myself?", a: "Every report links its pinned block, the contracts it read and the transactions involved on the Robinhood Chain explorer. The recorded week ships as a data file that can be re-derived offline, and it reproduces every logged pool swap exactly." },
    ...(onMainnet ? [
      { q: "What can the payment contract do with my funds?", a: `Only one thing: when you pay for a watch, it moves exactly the listed price (${pc?.price} ${pc?.tokenSymbol}) from your wallet straight to the treasury, once per order, after you sign a permit for that exact amount. It holds no funds, cannot take more than the price, and cannot touch any other token you hold. Its source code is published and verified as an exact match of the deployed bytecode.` },
      { q: "Has the contract been audited?", a: "Not by a third-party audit firm yet. The source is public and verified on Sourcify as an exact match, it is under 100 lines built on OpenZeppelin, and it has its own test suite. The owner wallet can change the watch price and the treasury address; a price change makes older unpaid orders fail rather than overcharge." },
    ] : []),
    { q: "Which networks does AFTERBELL use?", a: `Analysis reads Robinhood Chain mainnet (chain 4663) and never sends transactions there on your behalf. Watch payments happen on ${pc?.networkName ?? "Robinhood Chain"} (chain ${pc?.chainId ?? 4663}) in ${pc?.tokenSymbol ?? "USDG"}. Both are shown wherever they matter.` },
    { q: "Is this financial advice?", a: "No. AFTERBELL reports what a sale would return at a specific block. Prices and liquidity move, so the number is a verified estimate, not a guarantee or a recommendation." },
  ];
  const runsTotal = state?.runsTotal ?? 0;
  let story: ReplayPayload["points"][number] | null = null;
  if (view) {
    let best = -Infinity;
    for (const p of view.points) {
      if (!p.pairReturnPpm || !p.usdReturnPpm) continue;
      const pr = Number(p.pairReturnPpm), ur = Number(p.usdReturnPpm);
      if (pr > 0 && ur < 0 && pr - ur > best) { best = pr - ur; story = p; }
    }
  }
  const last = view?.points.at(-1);
  const m = view?.meta.market;
  const verifier = pub?.report.verification;
  const claimsBy = (s: string) => pub?.report.claims.filter((c) => c.specialist === s) ?? [];
  let heroRun: HeroRunData | null = null;
  if (pub?.report.market && pub.run.started_at) {
    const t0 = Date.parse(pub.run.started_at);
    const short = (txt: string) => (txt.length > 118 ? txt.slice(0, 115).trimEnd() + "…" : txt);
    heroRun = {
      runId: pub.run.id, block: pub.report.pinned.block,
      market: `${pub.report.market.traded.symbol} / ${pub.report.market.stock.symbol}`,
      size: `${tok(pub.report.market.sizeBase, pub.report.market.traded.decimals, 0)} ${pub.report.market.traded.symbol}`,
      exit: usdg(pub.report.headline.netExitUsdg), exitStatus: pub.report.headline.exitStatus,
      mark: usdWad(pub.report.headline.usdMarkWad), markStale: pub.report.headline.usdMarkStale,
      checks: verifier ? `${verifier.checks.filter((c) => c.ok).length}/${verifier.checks.length} checks` : "verified",
      steps: pub.tasks.map((t) => {
        const st = t.started_at ? Date.parse(t.started_at) - t0 : 0, en = t.finished_at ? Date.parse(t.finished_at) - t0 : st;
        return { specialist: t.specialist, startMs: Math.max(0, st), endMs: Math.max(st + 400, en), durationS: `${((en - st) / 1000).toFixed(1)}s`, finding: short(claimsBy(t.specialist)[0]?.text ?? SPECIALIST_META[t.specialist].deliverable) };
      }),
    };
  }

  return (
    <>
      {/* ---------------- hero: after-hours horizon ---------------- */}
      <section className="hero4" aria-labelledby="hero-h">
        <HeroField shape="horizon" />
        <div className="hero4-planet">
          <Link className="hero-new" href="/elysium"><span className="hero-new-k">New</span> Live on Elysium: check any exit <span className="chev" aria-hidden="true">»</span></Link>
          <h1 id="hero-h">Six agents work your position.<span className="l2">You get the real exit.</span></h1>
          <p className="sub">Paste a Robinhood Chain token and your size. Six Hermes agents read the stock, the pool and every route into USDG, and hand you one verified number.</p>
          <form className="h2-form" action="/app/analyze" method="get" aria-label="Start an analysis">
            <label className="sr-only" htmlFor="h-addr">Token or pool address</label>
            <input id="h-addr" name="address" className="mono" placeholder="0x… token or pool" required pattern="^0x[0-9a-fA-F]{40}$" title="A 0x… contract address (42 characters)" spellCheck={false} autoComplete="off" />
            <label className="sr-only" htmlFor="h-size">Position size</label>
            <input id="h-size" name="size" className="mono" placeholder="Size" required inputMode="decimal" autoComplete="off" />
            <button className="pill solid" type="submit">Run the agents <span className="chev" aria-hidden="true">»</span></button>
          </form>
          <div className="h2-links">
            <Link href="#replay">Watch a recorded week</Link>
            <Link href="/agents">Meet the six agents</Link>
          </div>
        </div>
      </section>

      <ProofStrip f={proof} />

      {/* ---------------- two boxes: how it works / watch it happen ---------------- */}
      <section className="proof" aria-label="The six agents at work">
        <div className="proof-left">
          <h2>What happens when you press run</h2>
          <ol className="proof-steps">
            <li><span className="mono">01</span><div><b>Paste a position</b><p>A token paired with a Robinhood Stock Token, or its Uniswap pool, plus how many you hold.</p></div></li>
            <li><span className="mono">02</span><div><b>Six agents investigate</b><p>Pair, Stock, Flow, Exit, Replay and Verifier run on Hermes against one pinned block.</p></div></li>
            <li><span className="mono">03</span><div><b>Exit, then watch it</b><p>Get the USDG you could actually receive, with receipts, and set a seven-day floor alert.</p></div></li>
          </ol>
          <div className="proof-logos" aria-label="Built with">
            <span className="logo-item"><img className="round" src="/logos/hermes.png" alt="" /> Hermes Agent</span>
            <span className="logo-item"><img src="/logos/robinhood.svg" alt="" style={{ filter: "invert(.85)" }} /> Robinhood Chain</span>
            <span className="logo-item"><img src="/logos/chainlink.svg" alt="" style={{ filter: "invert(.85)" }} /> Chainlink</span>
            <span className="logo-item"><IconLock size={16} /> Privy</span>
          </div>
        </div>
        <div className="proof-right">
          {heroRun ? <HeroRun d={heroRun} /> : <p className="muted">Run the first analysis to see the agents here.</p>}
        </div>
      </section>

      <div className="band"><span className="xh tl" /><span className="xh tr" /><span className="xh bl" /><span className="xh br" /></div>

      {/* ---------------- live execution ---------------- */}
      <section className="section" id="agents-live" aria-labelledby="exec-h">
        <div className="sec-head">
          <h2 id="exec-h">Live execution.<span className="l2">Six agents, one verified exit.</span></h2>
          <p>Every analysis pins one Robinhood Chain block. Pair resolves the market, four specialists work in parallel, and the Verifier checks them before Hermes writes the brief.</p>
        </div>
        <div className="window">
          <div className="window-bar">
            <Mark size={16} /> <span style={{ color: "var(--text)" }}>AFTERBELL</span>
            <span className="dim">/</span> <span>Run {pub?.run.id ?? "—"}</span>
            {pub && <span className="tag ok" style={{ marginLeft: "auto" }}>{verifier ? `${verifier.checks.filter((c) => c.ok).length}/${verifier.checks.length} checks passed` : "succeeded"}</span>}
          </div>
          <div className="window-body">
            <div className="win-side" aria-hidden="true">
              <span className="on"><SpecIcon s="exit" /> Exit estimate</span>
              {SPECIALISTS.map((s) => <span key={s}><SpecIcon s={s} /> {SPECIALIST_META[s].title}</span>)}
              <span className="grp">Market</span>
              <span>{pub?.report.market ? `${pub.report.market.traded.symbol}/${pub.report.market.stock.symbol}` : "—"}</span>
            </div>
            <div>
              {pub && pub.report.market ? (
                <>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0,1fr))", borderBottom: "1px solid var(--line)" }}>
                    <MiniStat k={`Exit for ${tok(pub.report.market.sizeBase, pub.report.market.traded.decimals, 0)} ${pub.report.market.traded.symbol}`} v={`${usdg(pub.report.headline.netExitUsdg)} USDG`} strong />
                    <MiniStat k="USD mark" v={usdWad(pub.report.headline.usdMarkWad)} />
                    <MiniStat k="Pinned block" v={pub.report.pinned.block.toLocaleString("en-US")} />
                  </div>
                  <AgentGantt tasks={pub.tasks} runStart={pub.run.started_at} runEnd={pub.run.finished_at} />
                </>
              ) : (
                <p className="panel-b muted">Run the first analysis to see live agent timings here.</p>
              )}
            </div>
          </div>
        </div>
        <div className="feature-row">
          <div><h3><IconBolt size={16} /> Pinned to one block.</h3><p>All six specialists read the same Robinhood Chain block, so every number in a report agrees with every other.</p></div>
          <div><h3><IconLock size={16} /> Read-only by design.</h3><p>Agents get bounded MCP tools and a one-time task token. No wallet, no keys, no approvals on the token you hold.</p></div>
          <div><h3><IconClock size={16} /> Quotes that expire.</h3><p>Exit estimates carry their block and a 60-second validity window, then re-quote on demand.</p></div>
        </div>
      </section>

      <div className="band"><span className="xh tl" /><span className="xh tr" /><span className="xh bl" /><span className="xh br" /></div>

      {/* ---------------- Hermes bento ---------------- */}
      <section className="section" id="hermes" aria-labelledby="hermes-h">
        <div className="sec-head">
          <h2 id="hermes-h">Built on Hermes.<span className="l2">Every specialist is its own agent.</span></h2>
          <p>Each specialist runs as a separate Hermes Agent process with its own task token and only AFTERBELL&rsquo;s read-only tools. A seventh Hermes process writes the brief from verified claims.</p>
        </div>
        <div className="bento">
          <div>
            <div className="vignette">
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
                <img src="/logos/hermes.png" alt="" width={28} height={28} style={{ borderRadius: "50%", background: "#111" }} />
                <div><div style={{ fontWeight: 500 }}>Hermes Agent</div><div className="dim mono" style={{ fontSize: 11 }}>{hs.version ?? "Nous Research"}</div></div>
                <span className="tag ok" style={{ marginLeft: "auto" }}>profile: afterbell</span>
              </div>
              <div className="mono" style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.9 }}>
                {SPECIALISTS.map((s) => (
                  <div key={s} style={{ display: "flex", gap: 10, alignItems: "center" }}>
                    <span style={{ color: SPECIALIST_COLOR[s] }}>●</span>
                    <span style={{ color: "var(--text)" }}>hermes -p afterbell chat --oneshot</span>
                    <span>{s}</span>
                  </div>
                ))}
              </div>
            </div>
            <h3>One process per specialist</h3>
            <p>Pair runs first, then Stock, Flow, Exit and Replay in parallel, then the Verifier. Every execution has its own PID, timestamps and MCP calls you can audit.</p>
          </div>
          <div>
            <div className="vignette">
              <div className="dim" style={{ marginBottom: 10 }}>AFTERBELL MCP server · 7 tools</div>
              {MCP_TOOLS.map(([n, d]) => (
                <div key={n} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
                  <span className="mono" style={{ fontSize: 12 }}>{n}</span><span className="dim" style={{ fontSize: 12, textAlign: "right" }}>{d}</span>
                </div>
              ))}
            </div>
            <h3>A small, typed tool surface</h3>
            <p>Agents never compute prices. They call deterministic tools that read the chain, then cite the evidence those tools return.</p>
          </div>
          <div>
            <div className="vignette">
              {(verifier?.checks ?? []).slice(0, 8).map((c) => (
                <div key={c.id} style={{ display: "flex", gap: 10, padding: "5px 0", alignItems: "baseline" }}>
                  <span className="up">✓</span><span>{c.label}</span>
                </div>
              ))}
              {verifier && <div className="dim" style={{ marginTop: 8 }}>{verifier.checks.filter((c) => c.ok).length} of {verifier.checks.length} checks passed on the latest public run</div>}
            </div>
            <h3>The Verifier signs off</h3>
            <p>Identity by contract address and chain ID, provenance for every claim, timestamps, simulation status and arithmetic, all re-checked before the brief.</p>
          </div>
          <div>
            <div className="vignette">
              <div className="dim" style={{ marginBottom: 10 }}>Agent feed · latest public run</div>
              {(["exit", "stock", "flow", "replay"] as const).map((s) => {
                const c = claimsBy(s)[0];
                return c ? (
                  <div key={s} style={{ display: "flex", gap: 12, padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
                    <span className="agent-ico sm" style={{ color: SPECIALIST_COLOR[s] }}><SpecIcon s={s} /></span>
                    <div style={{ minWidth: 0 }}><div style={{ fontWeight: 500 }}>{SPECIALIST_META[s].title}</div><div className="muted" style={{ fontSize: 12.5, overflowWrap: "anywhere" }}>{c.text}</div></div>
                  </div>
                ) : null;
              })}
            </div>
            <h3>Findings with receipts</h3>
            <p>Each finding links to the block, contract or transaction it came from. Interpretation is labelled as interpretation.</p>
          </div>
        </div>
        <p style={{ marginTop: 24 }}><Link className="pill ghost sm" href="/agents">How the agents work <span className="chev">»</span></Link></p>
      </section>

      <div className="band"><span className="xh tl" /><span className="xh tr" /><span className="xh bl" /><span className="xh br" /></div>

      {/* ---------------- live markets ---------------- */}
      <section className="section" id="markets" aria-labelledby="mk-h">
        <div className="sec-head">
          <h2 id="mk-h">Live markets.<span className="l2">Tokens paired with Stock Tokens.</span></h2>
          <p>{markets ? `${markets.pools} funded Uniswap V2 pools across ${markets.stocksCovered} Robinhood Stock Tokens, indexed from ${markets.totalPairsScanned.toLocaleString("en-US")} pairs and read live at block ${markets.block.toLocaleString("en-US")}.` : "Indexed from the official Uniswap V2 factory on Robinhood Chain."}</p>
        </div>
        {markets && (
          <>
            <div className="stat-row" style={{ marginBottom: 20 }}>
              <div className="stat"><div className="v">{markets.pools}</div><div className="k">Stock-paired pools</div></div>
              <div className="stat"><div className="v">{markets.stocksCovered}</div><div className="k">Stock Tokens covered</div></div>
              <div className="stat"><div className="v">{runsTotal}</div><div className="k">Analyses completed</div></div>
              <div className="stat"><div className="v">{markets.block.toLocaleString("en-US")}</div><div className="k">Latest block read</div></div>
            </div>
            <div className="panel"><MarketsTable rows={markets.rows.slice(0, 8)} analyzeHref="/app/analyze" /></div>
            <p style={{ marginTop: 18 }}><Link className="pill ghost sm" href="/markets">All {markets.pools} markets <span className="chev">»</span></Link></p>
          </>
        )}
      </section>

      <div className="band"><span className="xh tl" /><span className="xh tr" /><span className="xh bl" /><span className="xh br" /></div>

      {/* ---------------- replay ---------------- */}
      <section className="section" id="replay" aria-labelledby="replay-h">
        <div className="sec-head">
          <h2 id="replay-h">One week, replayed.<span className="l2">Block by block, from mainnet.</span></h2>
          {view && story && last && m ? (
            <p>On {utc(story.ts)}, {m.traded.symbol} was {pct(story.pairReturnPpm)} against {m.stock.symbol}, while the same {Number(view.sizeInput).toLocaleString("en-US")} {m.traded.symbol} were marked {pct(story.usdReturnPpm)} in dollars. By the weekend the {m.stock.symbol} feed had stopped, the mark read {usdWad(last.usdMarkWad)}, and the pool paid {usdg(last.exit.usdgOut)} USDG.</p>
          ) : <p>Scrub a recorded week of real Robinhood Chain data.</p>}
        </div>
        {view && <ReplayViewer initial={view} />}
      </section>

      <div className="band"><span className="xh tl" /><span className="xh tr" /><span className="xh bl" /><span className="xh br" /></div>

      {/* ---------------- watch ---------------- */}
      {pc && (<section className="section" id="watch" aria-labelledby="watch-h">
        <div className="sec-head">
          <h2 id="watch-h">Seven-day watch.<span className="l2">Paid in {pc.tokenSymbol}, checked every few minutes.</span></h2>
          <p>Set a floor like &ldquo;alert me if this exits below 800 USDG.&rdquo; AFTERBELL re-quotes your route on schedule and sends the Hermes specialists in when the floor is crossed.</p>
        </div>
        <div className="grid-2" style={{ gridTemplateColumns: "1fr 1fr" }}>
          <div className="window" style={{ padding: 28 }}>
            <div className="muted" style={{ fontSize: 14 }}>Watch package</div>
            <div style={{ display: "flex", alignItems: "baseline", gap: 8, margin: "8px 0 4px" }}><span className="num" style={{ fontSize: 44, letterSpacing: "-0.03em" }}>{pc.price}</span><span className="muted">{pc.tokenSymbol} / 7 days</span></div>
            <p className="dim" style={{ margin: "0 0 20px", fontSize: 14 }}>On {pc.networkName} (chain {pc.chainId})</p>
            <ul style={{ listStyle: "none", padding: 0, margin: "0 0 26px", display: "grid", gap: 10, fontSize: 14.5 }}>
              <li>✓ Deterministic exit quote every {Math.round(pc.cadenceSec / 60)} minutes</li>
              <li>✓ Hermes investigation when your floor is crossed</li>
              <li>✓ Alerts with block, route and quote age</li>
              <li>✓ One permit signature and one transaction, {pc.tokenSymbol} only</li>
            </ul>
            <Link className="pill solid" href="/app/watch">Start a watch</Link>
          </div>
          <div style={{ display: "grid", gap: 14 }}>
            {[{ i: <IconWatch size={18} />, t: "Durable", d: "Checks run from a persistent job queue and resume after restarts." },
              { i: <IconLock size={18} />, t: "Private", d: "Your size and threshold stay off-chain. Only an opaque order id is paid." },
              { i: <IconBolt size={18} />, t: "Exactly once", d: "Payments are verified on-chain and activate one watch, however many times you retry." }].map((x) => (
              <div key={x.t} className="panel panel-b" style={{ display: "flex", gap: 14 }}>
                <span className="agent-ico">{x.i}</span><div><div style={{ fontWeight: 500 }}>{x.t}</div><div className="muted" style={{ fontSize: 14 }}>{x.d}</div></div>
              </div>
            ))}
          </div>
        </div>
      </section>)}

      <div className="band"><span className="xh tl" /><span className="xh tr" /><span className="xh bl" /><span className="xh br" /></div>

      {/* ---------------- verify ---------------- */}
      <section className="section" id="verify" aria-labelledby="verify-h2">
        <div className="sec-head">
          <h2 id="verify-h2">Check every number.<span className="l2">Blocks, contracts, transactions.</span></h2>
          <p>Every figure links to where it came from. The replay ships as a file you can re-derive offline, and it reproduces every recorded pool swap exactly.</p>
        </div>
        {pub ? <VerifyPanel f={runVerifyFacts(pub.run, pub.tasks, pub.report)} /> : null}
      </section>

      <Faq items={faq} />

      {/* ---------------- final CTA ---------------- */}
      <section className="section" style={{ textAlign: "center", borderTop: "1px solid var(--line)" }}>
        <h2 style={{ fontSize: "clamp(34px, 5vw, 64px)", letterSpacing: "-0.04em", fontWeight: 500, margin: "0 0 14px", lineHeight: 1.02 }}>Stop guessing the mark.<span style={{ display: "block", color: "#74747c" }}>Know your exit.</span></h2>
        <p className="muted" style={{ margin: "0 auto 30px", maxWidth: "34em" }}>Log in, paste a token or pool, and get an evidence-backed USDG exit in about thirty seconds.</p>
        <div className="ctas">
          <Link className="pill ghost" href="/app">Launch app <span className="chev">»</span></Link>
          <a className="pill solid" href={SITE.xUrl} target="_blank" rel="noreferrer"><XLogo /> Follow on X</a>
        </div>
      </section>
    </>
  );
}

function SpecIcon({ s }: { s: (typeof SPECIALISTS)[number] }) {
  const I = SPECIALIST_ICON[s];
  return <I size={14} />;
}

function MiniStat({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div style={{ padding: "16px 20px", borderRight: "1px solid var(--line)", minWidth: 0 }}>
      <div className="muted" style={{ fontSize: 12.5 }}>{k}</div>
      <div className="num" style={{ fontSize: strong ? 26 : 20, letterSpacing: "-0.02em", marginTop: 4, overflowWrap: "anywhere" }}>{v}</div>
    </div>
  );
}
