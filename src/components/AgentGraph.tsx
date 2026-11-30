import { SPECIALIST_META, type Specialist } from "@/lib/agents/types";

export interface GraphTask { specialist: Specialist; status: string; started_at: string | null; finished_at: string | null }

const POS: Record<Specialist, [number, number]> = {
  pair: [90, 150], stock: [360, 45], flow: [360, 115], exit: [360, 185], replay: [360, 255], verifier: [630, 150],
};

function dur(t?: GraphTask) {
  if (!t?.started_at || !t.finished_at) return "";
  return `${((Date.parse(t.finished_at) - Date.parse(t.started_at)) / 1000).toFixed(1)}s`;
}

/** The specialist DAG: Pair, then four in parallel, then Verifier. Optional real timings. */
export function AgentGraph({ tasks }: { tasks?: GraphTask[] }) {
  const by = new Map(tasks?.map((t) => [t.specialist, t]));
  const color = (s: Specialist) => {
    const st = by.get(s)?.status;
    return st === "succeeded" ? "var(--gain)" : st === "running" ? "var(--brass)" : st === "failed" ? "var(--error)" : "var(--line-strong)";
  };
  const edges: [Specialist, Specialist][] = [["pair", "stock"], ["pair", "flow"], ["pair", "exit"], ["pair", "replay"], ["stock", "verifier"], ["flow", "verifier"], ["exit", "verifier"], ["replay", "verifier"]];
  return (
    <svg className="dag" viewBox="0 0 760 300" role="img" aria-label="Specialist dependency graph: Pair runs first; Stock, Flow, Exit and Replay run in parallel; Verifier runs last; Hermes writes the brief.">
      {edges.map(([a, b]) => {
        const [x1, y1] = POS[a], [x2, y2] = POS[b];
        const sx = x1 + 80, ex = x2 - 80;
        return <path key={a + b} d={`M${sx},${y1} C${(sx + ex) / 2},${y1} ${(sx + ex) / 2},${y2} ${ex},${y2}`} fill="none" stroke="var(--line-strong)" strokeWidth={1} />;
      })}
      <path d="M710,150 L745,150" stroke="var(--line-strong)" />
      {(Object.keys(POS) as Specialist[]).map((s) => {
        const [x, y] = POS[s];
        const t = by.get(s);
        return (
          <g key={s} transform={`translate(${x - 80},${y - 22})`}>
            <rect width={160} height={44} rx={8} fill="var(--ink-2)" stroke={color(s)} />
            <text x={14} y={19} fill="var(--paper)" fontSize={14}>{SPECIALIST_META[s].title}</text>
            <text x={14} y={35} fill="var(--dim)" fontSize={11} fontFamily="var(--font-mono)">{t ? `${t.status} ${dur(t)}` : s === "pair" ? "runs first" : s === "verifier" ? "runs last" : "parallel"}</text>
          </g>
        );
      })}
      <text x={752} y={140} fill="var(--silver)" fontSize={12} textAnchor="end">brief</text>
    </svg>
  );
}
