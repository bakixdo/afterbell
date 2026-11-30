"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReplayPoint } from "@/lib/replay/types";
import { ago, pct, short, signClass, tok, txUrl, usdg, usdWad, utc, wad } from "@/lib/format";
import { returnPpm } from "@/lib/math/units";

interface FlowItem { kind: "swap" | "mint" | "burn"; block: number; ts: number; tx: string; logIndex: number; tradedDelta: string; stockDelta: string }
export interface ReplayPayload {
  meta: {
    id: string; label: string; capturedAt: string; pinnedBlock: number; pinnedTimestamp: number; window: { fromBlock: number; toBlock: number; fromTs: number; toTs: number };
    market: { pair: string; traded: { symbol: string; decimals: number; address: string }; stock: { symbol: string; decimals: number; address: string }; quote: { symbol: string; decimals: number } };
    route: { venue: string; pool: string; feePips: number }[];
    feeds: { market: { name: string; proxy: string; heartbeatSec: number } };
    checks: { id: string; label: string; ok: boolean; detail: string }[];
  };
  size: string;
  sizeInput: string;
  points: ReplayPoint[];
  summary: { pairReturnPpm: string | null; usdReturnPpm: string | null; exitReturnPpm: string | null; exitCoverage: { reproduced: number; unavailable: number }; exitHaircutPpm: string | null };
  v3Reconstruction: { checked: number; exact: number };
  flow: FlowItem[];
}

const PRESETS = ["1000", "10000", "50000"];
const W = 1000; // viewBox width

function scaleY(vals: (number | null)[], h: number, pad = 18) {
  const v = vals.filter((x): x is number => x !== null && Number.isFinite(x));
  let lo = Math.min(...v), hi = Math.max(...v);
  if (!v.length) { lo = 0; hi = 1; }
  if (hi - lo < 1e-12) { hi += Math.abs(hi) * 0.01 + 1e-9; lo -= Math.abs(lo) * 0.01 + 1e-9; }
  const span = hi - lo;
  lo -= span * 0.08; hi += span * 0.08;
  return (x: number) => h - pad - ((x - lo) / (hi - lo)) * (h - pad * 2 - 14);
}

function runs<T>(pts: T[], test: (p: T) => boolean): [number, number][] {
  const out: [number, number][] = [];
  let s = -1;
  pts.forEach((p, i) => {
    if (test(p)) { if (s < 0) s = i; }
    else if (s >= 0) { out.push([s, i - 1]); s = -1; }
  });
  if (s >= 0) out.push([s, pts.length - 1]);
  return out;
}

export function ReplayViewer({ initial, compact = false }: { initial: ReplayPayload; compact?: boolean }) {
  const [data, setData] = useState(initial);
  const [idx, setIdx] = useState(initial.points.length - 1);
  const [sizeDraft, setSizeDraft] = useState(initial.sizeInput);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const m = data.meta.market;
  const pts = data.points;
  const t0 = pts[0].ts, t1 = pts[pts.length - 1].ts;
  const x = useCallback((ts: number) => ((ts - t0) / Math.max(1, t1 - t0)) * W, [t0, t1]);

  const loadSize = useCallback(async (s: string) => {
    const clean = s.replace(/[,\s_]/g, "");
    if (!/^\d+(\.\d+)?$/.test(clean) || Number(clean) <= 0) { setError("Enter a positive amount, for example 10000."); return; }
    setLoading(true); setError(null);
    try {
      const r = await fetch(`/api/replays/${data.meta.id}?size=${encodeURIComponent(clean)}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Replay request failed");
      setData(j);
      setSizeDraft(clean);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [data.meta.id]);

  const series = useMemo(() => {
    const pair = pts.map((p) => Number(p.pairPriceWad) / 1e18);
    const stock = pts.map((p) => (p.stockUsdWad ? Number(p.stockUsdWad) / 1e18 : null));
    const stock247 = pts.map((p) => (p.stockUsdContinuousWad ? Number(p.stockUsdContinuousWad) / 1e18 : null));
    const mark = pts.map((p) => (p.usdMarkWad ? Number(p.usdMarkWad) / 1e18 : null));
    const exit = pts.map((p) => (p.exit.status === "reproduced" ? Number(p.exit.usdgOut) / 10 ** m.quote.decimals : null));
    return { pair, stock, stock247, mark, exit };
  }, [pts, m.quote.decimals]);

  const closed = useMemo(() => runs(pts, (p) => p.session === "closed"), [pts]);
  const na = useMemo(() => runs(pts, (p) => p.exit.status !== "reproduced"), [pts]);
  const p = pts[idx];
  const first = pts[0];
  const currentFlow = useMemo(() => {
    let k = -1;
    data.flow.forEach((f, i) => { if (f.ts <= p.ts) k = i; });
    return k;
  }, [data.flow, p.ts]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-i="${currentFlow}"]`);
    if (el && listRef.current) {
      const c = listRef.current;
      const top = el.offsetTop - c.offsetTop;
      if (top < c.scrollTop || top > c.scrollTop + c.clientHeight - 40) c.scrollTop = top - c.clientHeight / 2;
    }
  }, [currentFlow]);

  const onPointer = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const ts = t0 + ((e.clientX - r.left) / r.width) * (t1 - t0);
    let best = 0, bd = Infinity;
    pts.forEach((q, i) => { const d = Math.abs(q.ts - ts); if (d < bd) { bd = d; best = i; } });
    setIdx(best);
  };

  function path(vals: (number | null)[], y: (v: number) => number, from = 0, to = vals.length - 1) {
    let d = "", pen = false;
    for (let i = from; i <= to; i++) {
      const v = vals[i];
      if (v === null) { pen = false; continue; }
      d += `${pen ? "L" : "M"}${x(pts[i].ts).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    }
    return d;
  }

  const bands = (h: number) => (
    <>
      {closed.map(([a, b]) => <rect key={`c${a}`} x={x(pts[a].ts)} y={0} width={Math.max(1, x(pts[b].ts) - x(pts[a].ts))} height={h} fill="rgba(167,174,184,0.06)" />)}
      {na.map(([a, b]) => <rect key={`n${a}`} x={x(pts[a].ts)} y={h - 6} width={Math.max(2, x(pts[b].ts) - x(pts[a].ts))} height={6} fill="rgba(242,125,125,0.35)" />)}
    </>
  );
  const cursor = (h: number) => <line x1={x(p.ts)} x2={x(p.ts)} y1={0} y2={h} stroke="var(--brass)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />;

  const H1 = compact ? 110 : 140, H2 = compact ? 100 : 120, H3 = compact ? 160 : 200;
  const y1 = scaleY(series.pair, H1);
  const y2 = scaleY([...series.stock, ...series.stock247], H2);
  const y3 = scaleY([...series.mark, ...series.exit], H3);
  const staleRuns = runs(pts, (q) => q.stockFeedStale);
  const pairRet = returnPpm(BigInt(first.pairPriceWad), BigInt(p.pairPriceWad));
  const usdRet = first.usdMarkWad && p.usdMarkWad ? returnPpm(BigInt(first.usdMarkWad), BigInt(p.usdMarkWad)) : null;
  const exitRet = first.exit.usdgOut && p.exit.usdgOut ? returnPpm(BigInt(first.exit.usdgOut), BigInt(p.exit.usdgOut)) : null;
  const gap = p.usdMarkWad && p.exit.usdgOut ? returnPpm(BigInt(p.usdMarkWad), BigInt(p.exit.usdgOut) * 10n ** 12n) : null;
  const sizeLabel = `${tok(data.size, m.traded.decimals, 0)} ${m.traded.symbol}`;
  const svgCommon = { viewBox: `0 0 ${W} 0`, preserveAspectRatio: "none" as const, onPointerMove: onPointer, onPointerDown: onPointer };

  return (
    <div className="replay" style={{ display: "grid", gap: 16 }}>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <span className="tag recorded" title={`Captured ${data.meta.capturedAt}`}>Recorded mainnet replay, captured {data.meta.capturedAt.slice(0, 10)}</span>
          <span className="tag">{m.traded.symbol}/{m.stock.symbol} on Uniswap V2</span>
          <span className="tag ok" title="Logged V3 swaps re-derived exactly from the reconstructed pool state">{data.v3Reconstruction.exact}/{data.v3Reconstruction.checked} swaps reproduced</span>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); loadSize(sizeDraft); }} style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }} aria-label="Replay position size">
          <span className="dim" style={{ fontSize: 13 }}>Position</span>
          {PRESETS.map((s) => (
            <button key={s} type="button" className="btn small" aria-pressed={data.size === (BigInt(s) * 10n ** BigInt(m.traded.decimals)).toString()} onClick={() => loadSize(s)} style={data.size === (BigInt(s) * 10n ** BigInt(m.traded.decimals)).toString() ? { borderColor: "var(--brass)", color: "var(--brass)" } : undefined}>
              {Number(s).toLocaleString("en-US")}
            </button>
          ))}
          <label className="sr-only" htmlFor="replay-size">Custom size in {m.traded.symbol}</label>
          <input id="replay-size" inputMode="decimal" value={sizeDraft} onChange={(e) => setSizeDraft(e.target.value)} style={{ width: 110, minHeight: 34, borderRadius: 4, border: "1px solid var(--line-strong)", background: "var(--ink)", padding: "0 10px" }} />
          <button className="btn small" type="submit" disabled={loading}>{loading ? "Replaying…" : "Replay size"}</button>
        </form>
      </div>
      {error && <p className="err" role="alert" style={{ margin: 0 }}>{error}</p>}

      <div className="figure-row" aria-live="polite">
        <div className="figure lead">
          <p className="label">Estimated exit for {sizeLabel}</p>
          <div className="value">{p.exit.status === "reproduced" ? `${usdg(p.exit.usdgOut)} USDG` : "Unavailable"}</div>
          <div className={`delta ${signClass(exitRet?.toString())}`}>{exitRet !== null ? `${pct(exitRet.toString())} since ${utc(first.ts)}` : p.exit.reason}</div>
          <div className="note">Hypothetical full sale replayed against pool state at block {p.block.toLocaleString("en-US")}</div>
        </div>
        <div className={`figure ${p.stockFeedStale ? "stale" : ""}`}>
          <p className="label">USD mark</p>
          <div className="value">{usdWad(p.usdMarkWad)}</div>
          <div className={`delta ${signClass(usdRet?.toString())}`}>{pct(usdRet?.toString())}</div>
          <div className="note">{p.stockFeedStale ? `Stale: ${m.stock.symbol} feed ${ago(p.stockFeedAgeSec ?? 0)} old` : `${m.stock.symbol} feed ${ago(p.stockFeedAgeSec ?? 0)} old`}{gap !== null ? `. Exit vs mark ${pct(gap.toString())}` : ""}</div>
        </div>
        <div className="figure">
          <p className="label">1 {m.traded.symbol} in {m.stock.symbol}</p>
          <div className="value">{wad(p.pairPriceWad, 6)}</div>
          <div className={`delta ${signClass(pairRet?.toString())}`}>{pct(pairRet?.toString())}</div>
          <div className="note">{p.session === "closed" ? "US market closed" : p.session === "regular" ? "Regular session" : p.session === "extended" ? "Extended hours" : "Overnight session"}</div>
        </div>
      </div>

      <div className="charts" role="group" aria-label="Replay charts, synchronized">
        <div className="chart" style={{ height: H1 }}>
          <span className="chart-title">{m.traded.symbol} price in {m.stock.symbol} (pool reserves)</span>
          <svg {...svgCommon} viewBox={`0 0 ${W} ${H1}`} aria-hidden="true">
            {bands(H1)}
            <path d={path(series.pair, y1)} fill="none" stroke="var(--paper)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
            {cursor(H1)}
          </svg>
        </div>
        <div className="chart" style={{ height: H2 }}>
          <span className="chart-title">{m.stock.symbol} reference, USD (Chainlink)</span>
          <svg {...svgCommon} viewBox={`0 0 ${W} ${H2}`} aria-hidden="true">
            {bands(H2)}
            <path d={path(series.stock247, y2)} fill="none" stroke="rgba(167,174,184,0.45)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            {runs(pts, (q) => !q.stockFeedStale).map(([a, b]) => <path key={a} d={path(series.stock, y2, Math.max(0, a - 1), b)} fill="none" stroke="var(--silver)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />)}
            {staleRuns.map(([a, b]) => <path key={"s" + a} d={path(series.stock, y2, Math.max(0, a - 1), b)} fill="none" stroke="var(--silver)" strokeWidth={1.5} strokeDasharray="5 5" vectorEffect="non-scaling-stroke" />)}
            {cursor(H2)}
          </svg>
        </div>
        <div className="chart" style={{ height: H3 }}>
          <span className="chart-title">Position: USD mark and estimated exit</span>
          <svg {...svgCommon} viewBox={`0 0 ${W} ${H3}`} aria-hidden="true">
            {bands(H3)}
            {runs(pts, (q) => !q.stockFeedStale).map(([a, b]) => <path key={a} d={path(series.mark, y3, Math.max(0, a - 1), b)} fill="none" stroke="var(--silver)" strokeWidth={1.25} vectorEffect="non-scaling-stroke" />)}
            {staleRuns.map(([a, b]) => <path key={"s" + a} d={path(series.mark, y3, Math.max(0, a - 1), b)} fill="none" stroke="var(--silver)" strokeWidth={1.25} strokeDasharray="5 5" vectorEffect="non-scaling-stroke" />)}
            <path d={path(series.exit, y3)} fill="none" stroke="var(--brass)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
            {cursor(H3)}
          </svg>
        </div>
        <div className="legend">
          <span><i /> Observed pool price</span>
          <span><i style={{ borderColor: "var(--silver)" }} /> Chainlink 24/5 mark</span>
          <span><i className="dash" /> Feed stale (older than heartbeat)</span>
          <span><i style={{ borderColor: "rgba(167,174,184,0.45)" }} /> Chainlink 24/7 feed</span>
          <span><i className="brass" /> Hypothetical full-size exit</span>
          <span><i style={{ borderTop: "8px solid rgba(167,174,184,0.12)" }} /> US market closed</span>
          {data.summary.exitCoverage.unavailable > 0 && <span><i className="na" /> Exit unavailable</span>}
        </div>
        <div className="scrub">
          <label htmlFor={`scrub-${data.meta.id}`} className="dim" style={{ fontSize: 12 }}>Time</label>
          <input id={`scrub-${data.meta.id}`} type="range" min={0} max={pts.length - 1} step={1} value={idx} onChange={(e) => setIdx(Number(e.target.value))} aria-valuetext={`${utc(p.ts)}, block ${p.block}`} />
          <span className="num" style={{ fontSize: 12, minWidth: 150, textAlign: "right" }}>{utc(p.ts)}</span>
        </div>
      </div>

      {!compact && (
        <div className="grid-2">
          <div className="panel">
            <div className="panel-h"><h3>What moved in the pool</h3><span className="dim" style={{ fontSize: 12 }}>{data.flow.length} events, each linked to its transaction</span></div>
            <ol className="evlist" ref={listRef} aria-label="Pool events">
              {data.flow.map((f, i) => {
                const sold = BigInt(f.tradedDelta) > 0n;
                return (
                  <li key={f.tx + f.logIndex} data-i={i} className={i === currentFlow ? "current" : undefined}>
                    <time dateTime={new Date(f.ts * 1000).toISOString()}>{utc(f.ts).replace(" UTC", "")}</time>
                    <span>
                      <button className="linkish" style={{ color: "var(--paper)", textDecoration: "none" }} onClick={() => { let best = 0; pts.forEach((q, k) => { if (q.ts <= f.ts) best = k; }); setIdx(best); }}>
                        {f.kind === "swap" ? (sold ? `Sold ${tok(f.tradedDelta, m.traded.decimals, 0)} ${m.traded.symbol}` : `Bought ${tok(f.tradedDelta.replace("-", ""), m.traded.decimals, 0)} ${m.traded.symbol}`) : f.kind === "mint" ? "Liquidity added" : "Liquidity removed"}
                      </button>
                      <span className="dim"> {f.kind === "swap" ? `for ${tok(f.stockDelta.replace("-", ""), m.stock.decimals, 3)} ${m.stock.symbol}` : `${tok(f.stockDelta.replace("-", ""), m.stock.decimals, 3)} ${m.stock.symbol}`}</span>
                    </span>
                    <a href={txUrl(f.tx)} target="_blank" rel="noreferrer" aria-label={`Transaction ${f.tx} on Blockscout`}>{short(f.tx, 4)}</a>
                  </li>
                );
              })}
            </ol>
          </div>
          <div className="panel">
            <div className="panel-h"><h3>This point</h3><a className="mono dim" style={{ fontSize: 12 }} href={`https://robinhoodchain.blockscout.com/block/${p.block}`} target="_blank" rel="noreferrer">block {p.block.toLocaleString("en-US")}</a></div>
            <div className="panel-b">
              <dl className="kv">
                <dt>Pool reserves</dt><dd className="num">{tok(p.reserveTraded, m.traded.decimals, 0)} {m.traded.symbol} / {tok(p.reserveStock, m.stock.decimals, 3)} {m.stock.symbol}</dd>
                <dt>{m.stock.symbol} via V2</dt><dd className="num">{p.exit.stockOut ? `${tok(p.exit.stockOut, m.stock.decimals, 4)} ${m.stock.symbol}` : "—"}</dd>
                <dt>Then V3 to USDG</dt><dd className="num">{p.exit.usdgOut ? `${usdg(p.exit.usdgOut)} USDG, ${p.exit.ticksCrossed} ticks crossed` : p.exit.reason}</dd>
                <dt>Swap fees</dt><dd className="num">{p.exit.v2FeeTraded ? `${tok(p.exit.v2FeeTraded, m.traded.decimals, 2)} ${m.traded.symbol} + ${tok(p.exit.v3FeeStock, m.stock.decimals, 5)} ${m.stock.symbol}` : "—"}</dd>
                <dt>{m.stock.symbol} feed</dt><dd className="num">{usdWad(p.stockUsdWad)} {p.stockFeedStale ? "(stale)" : ""}</dd>
                <dt>Session</dt><dd>{p.session} <span className="dim">(calendar interpretation)</span></dd>
              </dl>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
