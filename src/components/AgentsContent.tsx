import Link from "next/link";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SPECIALISTS, SPECIALIST_META, type Specialist } from "@/lib/agents/types";
import { SPECIALIST_COLOR, SPECIALIST_ICON, IconLock, IconClock, IconBolt, IconVerifier, IconChain, IconAgents } from "./icons";
import { AgentGantt } from "./AgentGantt";
import { hermesStatus, hermesProfile } from "@/server/hermes";
import { latestPublicRun } from "@/server/publicRuns";
import { db } from "@/server/db";
import { SITE } from "@/lib/site";

const IO: Record<Specialist, { in: string; out: string[]; tool: string }> = {
  pair: { in: "Pasted address + position size", out: ["pool, venue, factory confirmation", "traded token + Stock Token (by address and chain ID)", "pair price from reserves"], tool: "UniswapV2Factory.getPair · getReserves · RHJ registry" },
  stock: { in: "Stock Token from Pair", out: ["Chainlink 24/5 and 24/7 readings with age", "uiMultiplier, oraclePaused, tradability", "session interpretation and limits"], tool: "Chainlink latestRoundData · RHJ /assets and /prices" },
  flow: { in: "Pool from Pair", out: ["24h swaps, buys and sells", "largest moves with transaction links", "liquidity changes and pair move"], tool: "eth_getLogs Swap · Sync · Mint · Burn" },
  exit: { in: "Pool, Stock Token, size", out: ["every supported route into USDG", "best route, simulation-verified", "fees, gas, quote expiry"], tool: "V2 math · QuoterV2 · eth_call with state overrides" },
  replay: { in: "Pool from Pair", out: ["24h timeline: pair, USD mark, exit", "where historical coverage ends", "V3 swaps re-derived from logs"], tool: "Sync logs · Chainlink getRoundData · TickLens rollback" },
  verifier: { in: "All five outputs", out: ["accepted claims", "inconsistencies", "disclosed gaps"], tool: "identity · provenance · timestamps · arithmetic checks" },
};

export function AgentsContent({ inApp = false }: { inApp?: boolean }) {
  const hs = hermesStatus();
  const pub = latestPublicRun();
  let prompt = "";
  try { prompt = readFileSync(join(/*turbopackIgnore: true*/ process.cwd(), "hermes/prompts/specialist.md"), "utf8").split("\n").slice(0, 14).join("\n"); } catch { prompt = ""; }
  const recent = (() => {
    try {
      return db().prepare("SELECT r.id, r.mode, r.finished_at, r.input_json, (SELECT GROUP_CONCAT(t.specialist || ':' || CAST((julianday(t.finished_at)-julianday(t.started_at))*86400 AS INTEGER), ',') FROM tasks t WHERE t.run_id=r.id) AS durs FROM runs r WHERE r.status='succeeded' AND r.is_public=1 ORDER BY r.finished_at DESC LIMIT 6").all() as { id: string; mode: string; finished_at: string; input_json: string; durs: string }[];
    } catch { return []; }
  })();
  const findings = (s: Specialist) => pub?.report.claims.find((c) => c.specialist === s)?.text;
  const dur = (s: Specialist) => {
    const t = pub?.tasks.find((x) => x.specialist === s);
    return t?.started_at && t.finished_at ? ((Date.parse(t.finished_at) - Date.parse(t.started_at)) / 1000).toFixed(1) + "s" : null;
  };
  return (
    <div style={{ display: "grid", gap: 56 }}>
      {/* Hermes card */}
      <section className="grid-2" style={{ gridTemplateColumns: "1.2fr 1fr", alignItems: "center" }}>
        <div>
          <h1 style={{ fontSize: "clamp(34px, 4.6vw, 58px)", letterSpacing: "-0.04em", fontWeight: 500, lineHeight: 1.02, margin: 0 }}>Hermes runs the agents.<span style={{ display: "block", color: "#74747c" }}>Code does the math.</span></h1>
          <p className="muted" style={{ fontSize: 18, maxWidth: "34em", marginTop: 18 }}>AFTERBELL coordinates six Hermes Agent specialists over a read-only MCP server. Each one pulls evidence from Robinhood Chain at a single pinned block, cites it, and hands a typed result to the next. Prices, routes and arithmetic are always deterministic code.</p>
          <div className="ctas" style={{ justifyContent: "flex-start", marginTop: 22 }}>
            <Link className="pill solid" href={inApp ? "/app/analyze" : "/app"}>Run the agents</Link>
            <a className="pill ghost" href={SITE.hermesUrl} target="_blank" rel="noreferrer">Hermes Agent docs <span className="chev">»</span></a>
          </div>
        </div>
        <div className="window" style={{ padding: 24 }}>
          <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
            <img src="/logos/hermes.png" alt="Hermes Agent" width={52} height={52} style={{ borderRadius: "50%", background: "#111", border: "1px solid var(--line-2)" }} />
            <div><div style={{ fontWeight: 600, fontSize: 18 }}>Hermes Agent</div><div className="dim" style={{ fontSize: 13 }}>by Nous Research</div></div>
          </div>
          <dl className="kv" style={{ marginTop: 20 }}>
            <dt>Version</dt><dd className="mono" style={{ fontSize: 12.5 }}>{hs.version ?? "not detected"}</dd>
            <dt>Profile</dt><dd className="mono" style={{ fontSize: 12.5 }}>{hermesProfile()} (isolated)</dd>
            <dt>MCP server</dt><dd>{hs.mcpConfigured ? <span className="up">afterbell · 7 tools registered</span> : "not registered"}</dd>
            <dt>Model</dt><dd>{hs.providerKeyPresent ? <span className="up">connected</span> : <span className="muted">add a model key to hand the specialists to Hermes</span>}</dd>
            <dt>Invocation</dt><dd className="mono" style={{ fontSize: 12 }}>hermes -p {hermesProfile()} chat --oneshot --toolsets mcp-afterbell</dd>
          </dl>
        </div>
      </section>

      {/* specialists */}
      <section>
        <h2 style={{ fontSize: 28, fontWeight: 500, letterSpacing: "-0.03em", margin: "0 0 18px" }}>The six specialists</h2>
        <div className="bento" style={{ gridTemplateColumns: "repeat(3, minmax(0,1fr))" }}>
          {SPECIALISTS.map((s) => {
            const I = SPECIALIST_ICON[s];
            return (
              <div key={s} style={{ borderRight: "1px solid var(--line)", borderBottom: "1px solid var(--line)" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <span className="agent-ico" style={{ color: SPECIALIST_COLOR[s] }}><I /></span>
                  <div><div style={{ fontWeight: 600 }}>{SPECIALIST_META[s].title} specialist</div><div className="dim mono" style={{ fontSize: 11.5 }}>{SPECIALIST_META[s].dependsOn.length ? `after ${SPECIALIST_META[s].dependsOn.join(", ")}` : "runs first"}{dur(s) ? ` · last run ${dur(s)}` : ""}</div></div>
                </div>
                <p style={{ margin: "14px 0 10px", fontSize: 14.5 }}>{SPECIALIST_META[s].deliverable}</p>
                <div className="dim" style={{ fontSize: 12.5, marginBottom: 6 }}>Input: {IO[s].in}</div>
                <ul style={{ margin: "0 0 10px", paddingLeft: 18, fontSize: 13.5, color: "var(--muted)" }}>{IO[s].out.map((o) => <li key={o}>{o}</li>)}</ul>
                <div className="mono dim" style={{ fontSize: 11.5 }}>{IO[s].tool}</div>
                {findings(s) && <div style={{ marginTop: 14, padding: 12, borderRadius: 10, background: "var(--panel-2)", border: "1px solid var(--line)", fontSize: 13, color: "var(--muted)", overflowWrap: "anywhere" }}><span style={{ color: SPECIALIST_COLOR[s] }}>Latest finding · </span>{findings(s)}</div>}
              </div>
            );
          })}
        </div>
      </section>

      {/* anatomy */}
      <section>
        <h2 style={{ fontSize: 28, fontWeight: 500, letterSpacing: "-0.03em", margin: "0 0 18px" }}>Anatomy of a run</h2>
        <ol style={{ listStyle: "none", padding: 0, margin: "0 0 20px", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 12 }}>
          {[["Pin", "The coordinator pins latest − 2 on chain 4663; every read uses that block."], ["Resolve", "Pair confirms the pool with the official factory and matches the Stock Token."], ["Investigate", "Stock, Flow, Exit and Replay run in parallel, each as its own Hermes process."], ["Verify", "The Verifier re-checks identity, provenance, timestamps and arithmetic."], ["Brief", "A seventh Hermes process writes the brief, citing only verified claims."]].map(([t, d], i) => (
            <li key={t} className="panel panel-b"><div className="mono dim" style={{ fontSize: 12 }}>0{i + 1}</div><div style={{ fontWeight: 600, margin: "6px 0 4px" }}>{t}</div><div className="muted" style={{ fontSize: 13.5 }}>{d}</div></li>
          ))}
        </ol>
        {pub && (
          <div className="window">
            <div className="window-bar"><IconAgents size={15} /> Real timings · run {pub.run.id} · block {pub.report.pinned.block.toLocaleString("en-US")}</div>
            <AgentGantt tasks={pub.tasks} runStart={pub.run.started_at} runEnd={pub.run.finished_at} />
          </div>
        )}
      </section>

      {/* guardrails + MCP + prompt */}
      <section className="grid-2" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <div className="panel">
          <div className="panel-h"><h3>Guardrails</h3></div>
          <div className="panel-b" style={{ display: "grid", gap: 14 }}>
            {[[<IconLock key="a" size={16} />, "Read-only tools", "Agents can read the chain and submit findings. No wallet, no signing, no job control, no secrets."],
              [<IconChain key="b" size={16} />, "One-time task tokens", "192-bit tokens, stored hashed, scoped to a single task. A forged token is rejected."],
              [<IconClock key="c" size={16} />, "Timeouts, retries, cancel", `${Math.round(Number(process.env.HERMES_TASK_TIMEOUT_MS || 300000) / 1000)}s per specialist, ${process.env.TASK_MAX_ATTEMPTS || 2} attempts, cancellation kills the processes.`],
              [<IconVerifier key="d" size={16} />, "Evidence or it didn't happen", "Every fact must cite an ev_ id from its own tool call. The brief may only cite verified claims."],
              [<IconBolt key="e" size={16} />, "Untrusted data stays data", "Token names, symbols and tool output are sanitized and never treated as instructions."]].map(([i, t, d]) => (
              <div key={t as string} style={{ display: "flex", gap: 12 }}><span className="agent-ico sm">{i}</span><div><div style={{ fontWeight: 500 }}>{t}</div><div className="muted" style={{ fontSize: 13.5 }}>{d}</div></div></div>
            ))}
          </div>
        </div>
        <div className="panel">
          <div className="panel-h"><h3>The specialist prompt</h3><span className="dim mono" style={{ fontSize: 12 }}>hermes/prompts/specialist.md</span></div>
          <pre className="mono" style={{ margin: 0, padding: 18, fontSize: 12, whiteSpace: "pre-wrap", color: "var(--muted)", border: 0 }}>{prompt}</pre>
        </div>
      </section>

      {recent.length > 0 && (
        <section className="panel">
          <div className="panel-h"><h3>Recent agent activity</h3><span className="dim" style={{ fontSize: 12 }}>Public runs</span></div>
          <div className="scroll-x">
            <table className="table">
              <thead><tr><th>Run</th><th>Finished</th>{SPECIALISTS.map((s) => <th key={s} className="r">{SPECIALIST_META[s].title}</th>)}</tr></thead>
              <tbody>{recent.map((r) => {
                const d = Object.fromEntries((r.durs || "").split(",").map((x) => x.split(":")));
                return <tr key={r.id}><td><Link className="addr" href={`/app/runs/${r.id}`}>{r.id}</Link></td><td className="num">{r.finished_at.replace("T", " ").slice(0, 16)}</td>{SPECIALISTS.map((s) => <td key={s} className="r num">{d[s] ? `${d[s]}s` : "<1s"}</td>)}</tr>;
              })}</tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
