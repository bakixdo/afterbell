"use client";
import { useMemo, useState } from "react";
import type { PairData, ReplayData } from "@/lib/agents/types";
import { pct, usdg, usdWad, utc, wad } from "@/lib/format";
import { returnPpm } from "@/lib/math/units";

const W = 1000;

/** 24h live reconstruction from the Replay specialist: pair price, USD mark vs exit, one scrubber. */
export function LiveTimeline({ replay, market }: { replay: ReplayData; market: PairData }) {
  const s = replay.series;
  const [i, setI] = useState(s.length - 1);
  const t0 = s[0][0], t1 = s[s.length - 1][0];
  const x = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * W;
  const pair = s.map((p) => Number(p[1]) / 1e18);
  const mark = s.map((p) => (p[2] ? Number(p[2]) / 1e18 : null));
  const exit = s.map((p) => (p[3] ? Number(p[3]) / 10 ** market.quote.decimals : null));
  const yOf = (vals: (number | null)[], h: number) => {
    const v = vals.filter((a): a is number => a !== null);
    let lo = Math.min(...v), hi = Math.max(...v);
    if (hi - lo < 1e-12) { hi += 1e-6 + Math.abs(hi) * 0.01; lo -= 1e-6 + Math.abs(lo) * 0.01; }
    return (a: number) => h - 14 - ((a - lo) / (hi - lo)) * (h - 40);
  };
  const path = (vals: (number | null)[], y: (a: number) => number) => {
    let d = "", pen = false;
    vals.forEach((v, k) => { if (v === null) { pen = false; return; } d += `${pen ? "L" : "M"}${x(s[k][0]).toFixed(1)},${y(v).toFixed(1)}`; pen = true; });
    return d;
  };
  const y1 = useMemo(() => yOf(pair, 110), [s]); // eslint-disable-line react-hooks/exhaustive-deps
  const y2 = useMemo(() => yOf([...mark, ...exit], 150), [s]); // eslint-disable-line react-hooks/exhaustive-deps
  const p = s[i];
  const pick = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const t = t0 + ((e.clientX - r.left) / r.width) * (t1 - t0);
    let best = 0, bd = Infinity;
    s.forEach((q, k) => { const d = Math.abs(q[0] - t); if (d < bd) { bd = d; best = k; } });
    setI(best);
  };
  const pairRet = returnPpm(BigInt(s[0][1]), BigInt(p[1]));
  return (
    <section className="panel" aria-labelledby="tl-h">
      <div className="panel-h">
        <h2 id="tl-h">Last {Math.round((replay.window.toTs - replay.window.fromTs) / 3600)}h, reconstructed from logs</h2>
        <span className="dim" style={{ fontSize: 12 }}>{replay.exitCoverage.reproduced}/{replay.points} exit points reproduced, {replay.v3Reconstruction.exact}/{replay.v3Reconstruction.checked} swaps re-derived. Coverage ends at {replay.coverageEnds}.</span>
      </div>
      <div className="charts" style={{ border: 0, borderRadius: 0 }}>
        <div className="chart" style={{ height: 110 }}>
          <span className="chart-title">1 {market.traded.symbol} in {market.stock.symbol}</span>
          <span className="chart-val">{wad(p[1], 8)} <span className={pairRet && pairRet < 0n ? "loss" : "gain"}>{pct(pairRet?.toString())}</span></span>
          <svg viewBox={`0 0 ${W} 110`} preserveAspectRatio="none" onPointerMove={pick} onPointerDown={pick} aria-hidden="true">
            <path d={path(pair, y1)} fill="none" stroke="var(--paper)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
            <line x1={x(p[0])} x2={x(p[0])} y1={0} y2={110} stroke="var(--brass)" vectorEffect="non-scaling-stroke" />
          </svg>
        </div>
        <div className="chart" style={{ height: 150 }}>
          <span className="chart-title">USD mark (silver{p[4] ? ", stale" : ""}) and hypothetical exit (brass)</span>
          <span className="chart-val">{usdWad(p[2])} / {p[3] ? `${usdg(p[3])} USDG` : "exit unavailable"}</span>
          <svg viewBox={`0 0 ${W} 150`} preserveAspectRatio="none" onPointerMove={pick} onPointerDown={pick} aria-hidden="true">
            <path d={path(mark, y2)} fill="none" stroke="var(--silver)" strokeWidth={1.25} strokeDasharray={p[4] ? "5 5" : undefined} vectorEffect="non-scaling-stroke" />
            <path d={path(exit, y2)} fill="none" stroke="var(--brass)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
            <line x1={x(p[0])} x2={x(p[0])} y1={0} y2={150} stroke="var(--brass)" vectorEffect="non-scaling-stroke" />
          </svg>
        </div>
        <div className="scrub">
          <label htmlFor="live-scrub" className="dim" style={{ fontSize: 12 }}>Time</label>
          <input id="live-scrub" type="range" min={0} max={s.length - 1} value={i} onChange={(e) => setI(Number(e.target.value))} aria-valuetext={utc(p[0])} />
          <span className="num" style={{ fontSize: 12 }}>{utc(p[0])}</span>
        </div>
      </div>
    </section>
  );
}
