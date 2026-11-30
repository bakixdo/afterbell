"use client";
import { useEffect, useRef, useState } from "react";
import { SPECIALISTS, SPECIALIST_META, type Specialist } from "@/lib/agents/types";
import { SPECIALIST_COLOR, SPECIALIST_ICON } from "./icons";

export interface HeroRunData {
  runId: string;
  block: number;
  market: string;
  size: string;
  exit: string;
  exitStatus: string;
  mark: string;
  markStale: boolean;
  checks: string;
  steps: { specialist: Specialist; startMs: number; endMs: number; finding: string; durationS: string }[];
}

const PLAY_MS = 7000; // the real run is compressed into ~7s
const HOLD_MS = 4500;

/**
 * Replays a real AFTERBELL run: each specialist starts and finishes at its
 * recorded (scaled) time with its actual finding, then the verified exit appears.
 * Static final state under reduced motion; paused offscreen.
 */
export function HeroRun({ d }: { d: HeroRunData }) {
  const total = Math.max(...d.steps.map((s) => s.endMs), 1);
  const [t, setT] = useState(PLAY_MS + 1);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0, start = performance.now(), visible = true;
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) { start = performance.now() - 0; loop(); } });
    const loop = () => {
      cancelAnimationFrame(raf);
      const tick = (now: number) => {
        if (!visible || document.hidden) return;
        const el = (now - start) % (PLAY_MS + HOLD_MS);
        setT(el);
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    };
    if (ref.current) io.observe(ref.current);
    const onVis = () => { if (!document.hidden) loop(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { cancelAnimationFrame(raf); io.disconnect(); document.removeEventListener("visibilitychange", onVis); };
  }, []);

  const scaled = (ms: number) => (ms / total) * PLAY_MS;
  const done = t >= PLAY_MS;
  const doneCount = d.steps.filter((s) => t >= scaled(s.endMs)).length;

  return (
    <div className="hero-run" ref={ref} aria-label={`Replay of real run ${d.runId}`}>
      <div className="hr-head">
        <div>
          <div className="hr-title">{d.market} <span className="dim">· {d.size}</span></div>
          <div className="dim mono" style={{ fontSize: 11.5 }}>run {d.runId} · block {d.block.toLocaleString("en-US")}</div>
        </div>
        <span className={`tag ${done ? "ok" : "warn"}`} aria-live="polite">{done ? "Verified" : `${doneCount}/6 agents done`}</span>
      </div>
      <ol className="hr-steps">
        {SPECIALISTS.map((sp, i) => {
          const s = d.steps.find((x) => x.specialist === sp)!;
          const state = t >= scaled(s.endMs) ? "done" : t >= scaled(s.startMs) ? "run" : "wait";
          const I = SPECIALIST_ICON[sp];
          const w = Math.min(100, Math.max(0, ((t - scaled(s.startMs)) / Math.max(1, scaled(s.endMs) - scaled(s.startMs))) * 100));
          return (
            <li key={sp} className={`hr-step ${state}`}>
              <span className="hr-n mono">0{i + 1}</span>
              <span className="agent-ico sm" style={{ color: SPECIALIST_COLOR[sp] }}><I /></span>
              <div className="hr-body">
                <div className="hr-row">
                  <span className="hr-name">{SPECIALIST_META[sp].title}</span>
                  <span className="hr-state mono">{state === "done" ? `✓ ${s.durationS}` : state === "run" ? "working…" : "queued"}</span>
                </div>
                <div className="hr-bar"><i style={{ width: `${state === "done" ? 100 : state === "run" ? w : 0}%`, background: SPECIALIST_COLOR[sp] }} /></div>
                <div className="hr-find">{state === "done" ? s.finding : state === "run" ? "Reading Robinhood Chain…" : " "}</div>
              </div>
            </li>
          );
        })}
      </ol>
      <div className={`hr-result ${done ? "on" : ""}`}>
        <div>
          <div className="dim" style={{ fontSize: 12.5 }}>Estimated exit</div>
          <div className="hr-exit mono">{d.exit} <span>USDG</span></div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div className="up" style={{ fontSize: 12.5 }}>{d.exitStatus === "simulation-verified" ? "Simulation-verified" : "Quoted"} · {d.checks}</div>
          <div className="dim" style={{ fontSize: 12.5 }}>USD mark {d.mark}{d.markStale ? " (stale, market closed)" : ""}</div>
        </div>
      </div>
    </div>
  );
}
