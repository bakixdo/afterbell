"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { SPECIALIST_META, type Specialist } from "@/lib/agents/types";
import type { Report, Brief } from "@/lib/report/assemble";
import type { Evidence } from "@/lib/report/evidence";
import { addrUrl, ago, blockUrl, isoShort, pct, short, signClass, tok, txUrl, usdg, usdWad, wad } from "@/lib/format";
import { LiveTimeline } from "./LiveTimeline";

interface TaskView {
  id: string; specialist: Specialist; executor: string; status: string; attempt: number; error: string | null; startedAt: string | null; finishedAt: string | null;
  result: { status: string; reason?: string; claims: { id: string; kind: string; text: string; evidenceIds: string[] }[]; evidenceCount: number } | null;
  findings: { author: string; summary: string; notes: { text: string; kind: string; evidenceIds: string[] }[] } | null;
  process: { executor: string; pid: number | null; exitCode: number | null; durationMs: number | null; timedOut: boolean } | null;
}
interface RunPayload {
  run: { id: string; kind: string; mode: string; status: string; isPublic: boolean; input: { address: string; size: string }; chainId: number; pinnedBlock: number | null; pinnedTimestamp: number | null; error: string | null; createdAt: string; startedAt: string | null; finishedAt: string | null };
  tasks: TaskView[];
  toolCalls: { id: string; task_id: string; tool: string; via: string; result_summary: string | null; ok: number; error: string | null; caller_pid: number | null; started_at: string; finished_at: string }[];
  evidence: Evidence[];
  report: Report | null;
  brief: (Brief & { process?: unknown }) | null;
  hermesExecutions: { ok: boolean; detail: string; version: string | null };
}

interface LiveQuote {
  status: string; reason: string | null; block: number | null; quotedAt: string | null; expiresAt: string | null; ttlSec: number | null;
  netUsdg: string | null; netAfterGasUsdg: string | null; exitStatus: string; route: string | null; gasUsdWad: string | null; checkedAt: string;
}

async function fetchRun(id: string): Promise<RunPayload> {
  const r = await fetch(`/api/runs/${id}`, { cache: "no-store" });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || "Could not load run");
  return j;
}

function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function RunView({ id }: { id: string }) {
  const [data, setData] = useState<RunPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [events, setEvents] = useState<{ seq: number; at: string; type: string; data: Record<string, unknown> }[]>([]);
  const now = useNow();

  const load = useCallback(() => {
    fetchRun(id).then(setData, (e: Error) => setError(e.message));
  }, [id]);

  useEffect(() => {
    fetchRun(id).then(setData, (e: Error) => setError(e.message));
    const es = new EventSource(`/api/runs/${id}/events`);
    let pending: ReturnType<typeof setTimeout> | null = null;
    const onAny = (ev: MessageEvent) => {
      try {
        const j = JSON.parse(ev.data);
        setEvents((x) => (x.some((y) => y.seq === j.seq) ? x : [...x, j].slice(-200)));
      } catch {}
      if (!pending) pending = setTimeout(() => { pending = null; load(); }, 400);
    };
    for (const t of ["run.created", "run.started", "task.running", "task.succeeded", "task.failed", "task.skipped", "task.cancelled", "task.retry", "tool.called", "tool.failed", "hermes.spawn", "hermes.exit", "hermes.brief", "mcp.begin", "run.succeeded", "run.failed", "run.cancelled", "run.cancel_requested"]) es.addEventListener(t, onAny);
    es.addEventListener("end", () => { es.close(); load(); });
    es.onerror = () => { /* browser retries automatically */ };
    return () => { es.close(); if (pending) clearTimeout(pending); };
  }, [id, load]);

  // Live quote: once a finished report's quote has expired, re-quote at the latest block (same code as the Exit agent).
  const [live, setLive] = useState<{ loading: boolean; q: LiveQuote | null; error: string | null; tried: boolean }>({ loading: false, q: null, error: null, tried: false });
  const refreshQuote = useCallback(async () => {
    setLive((x) => ({ ...x, loading: true, error: null, tried: true }));
    try {
      const r = await fetch(`/api/runs/${id}/quote`, { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Could not refresh the quote");
      setLive({ loading: false, q: j as LiveQuote, error: null, tried: true });
    } catch (e) {
      setLive((x) => ({ ...x, loading: false, error: (e as Error).message }));
    }
  }, [id]);
  const verifiedExpiry = data?.report?.headline?.expiresAt ? Date.parse(data.report.headline.expiresAt) : null;
  const needsLive = data?.run.status === "succeeded" && !!data?.report?.headline?.netExitUsdg && verifiedExpiry !== null && now > verifiedExpiry;
  useEffect(() => { if (needsLive && !live.tried) void refreshQuote(); }, [needsLive, live.tried, refreshQuote]);

  const evIndex = useMemo(() => new Map((data?.evidence ?? []).map((e) => [e.id, e])), [data?.evidence]);

  if (error) return <div className="ws"><div className="notice bad" role="alert"><strong>{error}.</strong> Runs started without signing in are visible only in the browser that started them. <Link href="/app">Start a new analysis</Link>.</div></div>;
  if (!data) return <div className="ws" aria-busy="true"><div className="skeleton" style={{ height: 40, width: "50%" }} /><div className="skeleton" style={{ height: 140 }} /><div className="skeleton" style={{ height: 300 }} /></div>;

  const { run, report } = data;
  const m = report?.market;
  const h = report?.headline;
  const done = ["succeeded", "failed", "cancelled"].includes(run.status);
  const lq = live.q && live.q.status === "ok" && live.q.netUsdg ? live.q : null;
  const expiresAt = lq?.expiresAt ? Date.parse(lq.expiresAt) : h?.expiresAt ? Date.parse(h.expiresAt) : null;
  const expired = expiresAt !== null && now > expiresAt;
  const shownNet = lq?.netUsdg ?? h?.netExitUsdg ?? null;
  const shownStatus = lq ? lq.exitStatus : h?.exitStatus;
  const cancel = async () => {
    await fetch(`/api/runs/${id}/cancel`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    load();
  };

  return (
    <div className="ws">
      <header style={{ display: "grid", gap: 10 }}>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <h1>{m ? `${m.traded.symbol}/${m.stock.symbol} exit estimate` : "Analysis"}</h1>
          <span className={`tag ${run.status === "succeeded" ? "ok" : run.status === "failed" ? "bad" : run.status === "running" ? "warn" : ""}`}><span className={`status-dot ${run.status === "queued" ? "" : run.status}`} />{run.status}</span>
          <span className="tag" title={data.hermesExecutions.detail}>{run.mode !== "hermes" ? "Deterministic run" : data.hermesExecutions.version && /test double|stub/i.test(data.hermesExecutions.version) ? "Test-double run (not Hermes)" : `Hermes run${data.hermesExecutions.version ? `, ${data.hermesExecutions.version}` : ""}`}</span>
          {run.kind === "watch-investigation" && <span className="tag warn">Triggered by a watch alert</span>}
        </div>
        <dl className="kv">
          <dt>Address</dt><dd><a className="addr" href={addrUrl(run.input.address)} target="_blank" rel="noreferrer">{run.input.address}</a></dd>
          <dt>Position size</dt><dd className="num">{run.input.size} {m?.traded.symbol ?? ""}</dd>
          <dt>Analysis network</dt><dd>Robinhood Chain mainnet (chain {run.chainId}){run.pinnedBlock ? <> at block <a className="addr" href={blockUrl(run.pinnedBlock)} target="_blank" rel="noreferrer">{run.pinnedBlock.toLocaleString("en-US")}</a> <span className="dim">{run.pinnedTimestamp ? isoShort(run.pinnedTimestamp) : ""}</span></> : <span className="dim"> pinning block…</span>}</dd>
        </dl>
      </header>

      {run.status === "failed" && <div className="notice bad" role="alert"><strong>The analysis failed.</strong> {run.error}. <Link href="/app">Try again</Link>; if the public RPC is rate limiting, wait a minute.</div>}
      {run.status === "cancelled" && <div className="notice">This analysis was cancelled.</div>}
      {report && report.status === "unsupported" && <div className="notice warn" role="status"><strong>Unsupported market.</strong> {report.reason}</div>}

      {/* Most prominent output: estimated net exit */}
      <section aria-labelledby="exit-h">
        <h2 id="exit-h" className="sr-only">Estimated exit</h2>
        <div className="figure-row" aria-live="polite">
          <div className="figure lead">
            <p className="label">Estimated net exit{m ? ` for ${tok(m.sizeBase, m.traded.decimals, 2)} ${m.traded.symbol}` : ""}</p>
            <div className="value">{shownNet ? `${usdg(shownNet)} USDG` : done ? "Unavailable" : <span className="skeleton" style={{ display: "inline-block", width: 260, height: 40 }} />}</div>
            {shownNet && (
              <div className="delta" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <span className={`tag ${shownStatus === "simulation-verified" ? "ok" : "warn"}`}>{shownStatus === "simulation-verified" ? "Simulation-verified" : "Quote only"}</span>
                {lq && <span className="tag ok">Live quote</span>}
                {live.loading ? <span className="tag">Refreshing quote…</span>
                  : <span className={`tag ${expired ? "warn" : ""}`}>{expired ? `Quoted ${ago((now - expiresAt!) / 1000)} ago` : expiresAt ? `Quote valid ${Math.max(0, Math.round((expiresAt - now) / 1000))}s` : ""}</span>}
                {done && run.status === "succeeded" && expired && !live.loading && <button className="btn small" onClick={() => void refreshQuote()}>Refresh quote</button>}
              </div>
            )}
            <div className="note">{h?.exitRoute ?? (done ? "No supported route" : "Exit specialist working")}{h?.gasUsdWad ? `. Gas ≈ ${usdWad(h.gasUsdWad, 4)} itemized separately` : ""}{lq ? `. Live quote at block ${lq.block?.toLocaleString("en-US")} using the same code the Exit agent runs. The agents' verified report: ${h?.netExitUsdg ? usdg(h.netExitUsdg) : "—"} USDG at block ${(h?.requote?.block ?? report?.pinned.block)?.toLocaleString("en-US") ?? "—"}` : ""}{!lq && h?.requote ? `. Re-quoted at block ${h.requote.block.toLocaleString("en-US")} so it is current; the agents analysed block ${report?.pinned.block.toLocaleString("en-US") ?? "—"}${h.requote.pinnedNetExitUsdg ? ` (${usdg(h.requote.pinnedNetExitUsdg)} USDG there)` : ""}` : ""}</div>
          </div>
          <div className={`figure ${h?.usdMarkStale ? "stale" : ""}`}>
            <p className="label">USD mark</p>
            <div className="value">{h ? usdWad(h.usdMarkWad) : "—"}</div>
            <div className="note">{h?.referenceFeed ? `${h.referenceFeed}${h.usdMarkStale ? ", stale" : ""}` : "Waiting for Stock specialist"}</div>
            {h?.exitVsMarkPpm && <div className={`delta ${signClass(h.exitVsMarkPpm)}`}>Exit vs mark {pct(h.exitVsMarkPpm)}</div>}
          </div>
          <div className="figure">
            <p className="label">1 {m?.traded.symbol ?? "token"} in {m?.stock.symbol ?? "stock"}</p>
            <div className="value">{h?.pairPriceWad ? wad(h.pairPriceWad, 8) : "—"}</div>
            <div className={`delta ${signClass(report?.flow?.pairReturnPpm)}`}>{report?.flow?.pairReturnPpm ? `${pct(report.flow.pairReturnPpm)} in 24h` : ""}</div>
            <div className="note">Pair-denominated, from pool reserves</div>
          </div>
        </div>
        {live.error && <p className="dim" style={{ fontSize: 13 }}>Could not refresh the quote ({live.error}). <Link href={`/app?address=${run.input.address}&size=${run.input.size}`}>Start a new analysis</Link> for a fresh estimate.</p>}
      </section>

      <section aria-labelledby="agents-h2" className="panel">
        <div className="panel-h">
          <h2 id="agents-h2">Specialists</h2>
          <span className="dim" style={{ fontSize: 12 }}>{data.hermesExecutions.ok ? data.hermesExecutions.detail : run.mode === "hermes" ? data.hermesExecutions.detail : "Executed by AFTERBELL code; Hermes not configured for this run"}</span>
          {!done && run.status !== "queued" && <button className="btn small" onClick={cancel}>Cancel analysis</button>}
        </div>
        <div className="agents" style={{ border: 0, borderRadius: 0 }}>
          {data.tasks.map((t) => (
            <details key={t.id} className="agent">
              <summary>
                <span className="aname"><span className={`status-dot ${t.status}`} aria-hidden="true" />{SPECIALIST_META[t.specialist].title}</span>
                <span className="dim" style={{ fontSize: 12 }}>{t.status}{t.attempt > 1 ? `, attempt ${t.attempt}` : ""}</span>
                <span className="adeliv">{t.findings?.summary || t.result?.reason || SPECIALIST_META[t.specialist].deliverable}</span>
                <span className="atime">{t.startedAt ? t.startedAt.slice(11, 19) : "--:--:--"}{t.finishedAt && t.startedAt ? ` · ${((Date.parse(t.finishedAt) - Date.parse(t.startedAt)) / 1000).toFixed(1)}s` : ""}{t.process?.pid ? ` · pid ${t.process.pid}` : ""}</span>
              </summary>
              {t.error && <p className="err" style={{ fontSize: 13 }}>{t.error}</p>}
              {t.findings && (
                <ul>
                  {t.findings.notes.map((n, i) => (
                    <li key={i} className={n.kind === "interpretation" ? "interp" : undefined}>
                      {n.kind === "interpretation" && <span className="dim">Interpretation: </span>}{n.text}
                      {n.evidenceIds.map((e) => <a key={e} className="cite" href={`#${e}`}>{e}</a>)}
                    </li>
                  ))}
                </ul>
              )}
              <p className="dim" style={{ fontSize: 12, margin: "8px 0 0" }}>{t.result ? `${t.result.evidenceCount} evidence items. ` : ""}Findings by {t.findings?.author === "hermes" ? "Hermes" : t.findings ? "deterministic template" : "—"}.</p>
            </details>
          ))}
        </div>
      </section>

      {data.brief && (
        <section className="panel brief" aria-labelledby="brief-h">
          <div className="panel-h"><h2 id="brief-h">Brief</h2><span className="tag">{data.brief.label}</span></div>
          <div className="panel-b">
            {data.brief.sections.map((s) => (
              <div key={s.heading}>
                <h3>{s.heading}</h3>
                {s.sentences.map((x, i) => (
                  <p key={i} className={x.kind === "interpretation" ? "interp" : undefined}>
                    {x.text}
                    {x.kind === "interpretation" ? <span className="cite">interpretation</span> : x.claimIds.map((c) => <a key={c} className="cite" href={`#${c}`}>{c}</a>)}
                  </p>
                ))}
              </div>
            ))}
          </div>
        </section>
      )}

      {report?.replay && report.replay.series.length > 1 && m && <LiveTimeline replay={report.replay} market={m} />}

      {report?.exit && m && (
        <section className="panel" aria-labelledby="routes-h">
          <div className="panel-h"><h2 id="routes-h">Routes to USDG</h2><span className="dim" style={{ fontSize: 12 }}>Quoted at block {report.exit.block.toLocaleString("en-US")}</span></div>
          <div className="scroll-x">
            <table className="table">
              <thead><tr><th>Route</th><th>Pools</th><th className="r">USDG out</th><th>Status</th></tr></thead>
              <tbody>
                {report.exit.routes.map((r) => (
                  <tr key={r.id} style={r.id === report.exit?.best?.id ? { background: "rgba(212,176,106,0.07)" } : undefined}>
                    <td>{r.label}{r.id === report.exit?.best?.id && <span className="tag ok" style={{ marginLeft: 8 }}>best</span>}</td>
                    <td>{r.legs.map((l) => <a key={l.pool} className="addr" style={{ display: "block" }} href={addrUrl(l.pool)} target="_blank" rel="noreferrer">{l.venue === "uniswap-v2" ? "V2" : `V3 ${l.feePips / 10000}%`} {short(l.pool, 4)}</a>)}</td>
                    <td className="r num">{r.ok ? usdg(r.amountOut) : "—"}</td>
                    <td>{r.ok ? "quoted" : <span className="err">{r.error}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="panel-b">
            <dl className="kv">
              <dt>Simulation</dt><dd>{report.exit.simulation?.status}{report.exit.simulation?.reason ? `: ${report.exit.simulation.reason}` : ""}{report.exit.simulation?.gasUsed ? `, ${Number(report.exit.simulation.gasUsed).toLocaleString("en-US")} swap gas measured` : ""}</dd>
              <dt>Overrides</dt><dd>{report.exit.simulation?.overrides?.map((o) => `${o.kind} at ${short(o.address, 4)}: ${o.note}`).join("; ") || "none"}</dd>
              <dt>At marginal prices</dt><dd className="num">{report.exit.marginalUsdg ? `${usdg(report.exit.marginalUsdg)} USDG before fees and price impact` : "—"}</dd>
              <dt>Gas</dt><dd>{report.exit.gas ? `${Number(report.exit.gas.l2GasUnits).toLocaleString("en-US")} L2 gas${report.exit.gas.l1GasUnits ? ` + ${report.exit.gas.l1GasUnits} L1` : ""} at ${report.exit.gas.gasPriceWei} wei ≈ ${usdWad(report.exit.gas.costUsdWad, 4)}` : "unavailable"}</dd>
              <dt>After gas</dt><dd className="num">{report.exit.netAfterGasUsdg ? `${usdg(report.exit.netAfterGasUsdg)} USDG` : "—"}</dd>
            </dl>
            <ul className="dim" style={{ fontSize: 13, paddingLeft: 18, marginBottom: 0 }}>{report.exit.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
          </div>
        </section>
      )}

      {report?.flow && m && (
        <section className="panel" aria-labelledby="flow-h">
          <div className="panel-h"><h2 id="flow-h">What moved in the last {report.flow.window.hours}h</h2><span className="dim" style={{ fontSize: 12 }}>{report.flow.swaps} swaps, {report.flow.liquidity.length} liquidity changes</span></div>
          <ol className="evlist">
            {[...report.flow.largest, ...report.flow.liquidity].map((e) => (
              <li key={e.tx + e.logIndex}>
                <time>{isoShort(e.ts).slice(5, 16)}</time>
                <span>{e.kind === "swap" ? (BigInt(e.tradedDelta) > 0n ? "Sold " : "Bought ") + tok(e.tradedDelta.replace("-", ""), m.traded.decimals, 0) + " " + m.traded.symbol : e.kind === "mint" ? "Liquidity added" : "Liquidity removed"}<span className="dim"> {tok(e.stockDelta.replace("-", ""), m.stock.decimals, 4)} {m.stock.symbol}</span></span>
                <a href={txUrl(e.tx)} target="_blank" rel="noreferrer">{short(e.tx, 4)}</a>
              </li>
            ))}
            {report.flow.largest.length === 0 && <li><span /><span className="dim">No swaps in the window.</span></li>}
          </ol>
        </section>
      )}

      {report?.stock && (
        <section className="panel" aria-labelledby="stock-h">
          <div className="panel-h"><h2 id="stock-h">{report.stock.symbol} reference and session</h2><span className="tag">{report.stock.session.label}</span></div>
          <div className="panel-b" style={{ display: "grid", gap: 12 }}>
            <div className="scroll-x">
              <table className="table">
                <thead><tr><th>Feed</th><th className="r">USD</th><th>Updated</th><th>Age</th><th>Status</th></tr></thead>
                <tbody>{report.stock.feeds.map((f) => (
                  <tr key={f.proxy}><td><a className="addr" href={addrUrl(f.proxy)} target="_blank" rel="noreferrer">{f.name}</a></td><td className="r num">{tok(f.answer, f.decimals, 2)}</td><td className="num">{isoShort(f.updatedAt)}</td><td className="num">{ago(f.ageSec)}</td><td>{f.fresh ? <span className="tag ok">fresh</span> : <span className="tag warn">stale</span>}</td></tr>
                ))}</tbody>
              </table>
            </div>
            {report.stock.rest && <p className="dim" style={{ margin: 0, fontSize: 13 }}>RHJ REST: bid {report.stock.rest.bid}, ask {report.stock.rest.ask} at {report.stock.rest.generatedAt}. {report.stock.rest.note}</p>}
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: "var(--silver)" }}>{report.stock.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
          </div>
        </section>
      )}

      {report?.verification && (
        <section className="panel" aria-labelledby="ver-h">
          <div className="panel-h"><h2 id="ver-h">Verifier</h2><span className="dim" style={{ fontSize: 12 }}>{report.verification.checks.filter((c) => c.ok).length}/{report.verification.checks.length} checks passed</span></div>
          <div className="scroll-x">
            <table className="table">
              <tbody>{report.verification.checks.map((c) => <tr key={c.id}><td>{c.ok ? <span className="gain">pass</span> : <span className="err">fail</span>}</td><td>{c.label}</td><td className="dim" style={{ overflowWrap: "anywhere" }}>{c.detail}</td></tr>)}</tbody>
            </table>
          </div>
          {(report.verification.gaps.length > 0 || report.verification.inconsistencies.length > 0) && (
            <div className="panel-b">
              {report.verification.inconsistencies.map((g, i) => <p key={"i" + i} className="err" style={{ margin: "0 0 6px" }}>Inconsistency: {g.check}. {g.detail}</p>)}
              {report.verification.gaps.map((g, i) => <p key={"g" + i} className="silver" style={{ margin: "0 0 6px", fontSize: 14 }}>Gap: {g.check}. {g.detail}</p>)}
            </div>
          )}
        </section>
      )}

      {report && (
        <section className="panel" aria-labelledby="claims-h">
          <div className="panel-h"><h2 id="claims-h">Claims and evidence</h2><span className="dim" style={{ fontSize: 12 }}>{report.claims.length} claims, {data.evidence.length} evidence items, {data.toolCalls.length} tool calls</span></div>
          <div className="panel-b" style={{ display: "grid", gap: 10 }}>
            {report.claims.map((c) => (
              <div key={c.id} id={c.id} style={{ fontSize: 14 }}>
                <span className="cite" style={{ marginLeft: 0, marginRight: 6 }}>{c.id}</span>
                <span className={c.kind === "interpretation" ? "silver" : undefined}>{c.kind === "interpretation" ? "Interpretation: " : ""}{c.text}</span>
                {c.evidenceIds.map((e) => {
                  const ev = evIndex.get(e);
                  return (
                    <div key={e} id={e} className="dim" style={{ fontSize: 12, marginLeft: 16 }}>
                      {e} · {ev?.kind} · {ev?.summary}
                      {ev?.txHash && <> · <a href={txUrl(ev.txHash)} target="_blank" rel="noreferrer">tx</a></>}
                      {ev?.block && <> · <a href={blockUrl(ev.block)} target="_blank" rel="noreferrer">block {ev.block}</a></>}
                      {ev?.address && !ev.txHash && <> · <a href={addrUrl(ev.address)} target="_blank" rel="noreferrer">{short(ev.address, 4)}</a></>}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </section>
      )}

      <details className="panel">
        <summary className="panel-h" style={{ cursor: "pointer" }}><h2 style={{ fontSize: 15, margin: 0 }}>Run log</h2><span className="dim" style={{ fontSize: 12 }}>{events.length} streamed events, {data.toolCalls.length} tool calls</span></summary>
        <div className="scroll-x">
          <table className="table">
            <thead><tr><th>Time</th><th>Tool</th><th>Via</th><th>Caller pid</th><th>Result</th></tr></thead>
            <tbody>{data.toolCalls.map((t) => <tr key={t.id}><td className="num">{t.started_at.slice(11, 23)}</td><td className="mono">{t.tool}</td><td>{t.via}</td><td className="num">{t.caller_pid ?? "—"}</td><td>{t.ok ? t.result_summary : <span className="err">{t.error}</span>}</td></tr>)}</tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
