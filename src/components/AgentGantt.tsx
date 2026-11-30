import { SPECIALIST_META, type Specialist } from "@/lib/agents/types";
import { SPECIALIST_COLOR, SPECIALIST_ICON } from "./icons";

export interface GanttTask { specialist: Specialist; status: string; started_at: string | null; finished_at: string | null; executor?: string }

/** Real specialist timings from a run, laid out as a timeline (Pair → 4 parallel → Verifier → brief). */
export function AgentGantt({ tasks, runStart, runEnd }: { tasks: GanttTask[]; runStart?: string | null; runEnd?: string | null }) {
  const times = tasks.flatMap((t) => [t.started_at, t.finished_at]).filter(Boolean).map((s) => Date.parse(s!));
  const t0 = runStart ? Date.parse(runStart) : Math.min(...times);
  const t1 = Math.max(runEnd ? Date.parse(runEnd) : 0, ...times);
  const span = Math.max(1, t1 - t0);
  const pct = (ms: number) => `${((ms - t0) / span) * 100}%`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => `${((span * f) / 1000).toFixed(1)}s`);
  return (
    <div className="gantt">
      <div className="gantt-inner">
        <div className="gantt-axis" aria-hidden="true">{ticks.map((t) => <span key={t}>{t}</span>)}</div>
        {tasks.map((t) => {
          const s = t.started_at ? Date.parse(t.started_at) : t0;
          const e = t.finished_at ? Date.parse(t.finished_at) : s;
          const Icon = SPECIALIST_ICON[t.specialist];
          const left = pct(s);
          const width = `max(2.2%, ${((e - s) / span) * 100}%)`;
          return (
            <div className="gantt-row" key={t.specialist}>
              <div className="gantt-label" style={{ left: `min(${left}, 70%)` }}>
                <span className="sq" style={{ background: SPECIALIST_COLOR[t.specialist] }} />
                <Icon size={13} /> {SPECIALIST_META[t.specialist].title} specialist
                <small>{((e - s) / 1000).toFixed(1)}s · {t.executor === "hermes" ? "Hermes" : "in-process"}</small>
              </div>
              <div className="gantt-bar" style={{ left, width, ["--c" as string]: `${SPECIALIST_COLOR[t.specialist]}66` }} title={`${t.specialist}: ${t.status}`} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
