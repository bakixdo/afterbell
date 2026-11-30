import Link from "next/link";
import { Suspense } from "react";
import { session } from "@/server/http";
import { runsFor, publicRuns, userCounts } from "@/server/userData";
import { marketsSnapshot } from "@/server/markets";
import { hermesStatus, hermesProfile } from "@/server/hermes";
import { latestPublicRun } from "@/server/publicRuns";
import { paymentConfig } from "@/lib/payments/config";
import { RunsList } from "@/components/RunsList";
import { MarketsTable } from "@/components/MarketsTable";
import { AnalyzeForm } from "@/components/AnalyzeForm";
import { AgentGantt } from "@/components/AgentGantt";
import { SPECIALISTS, SPECIALIST_META } from "@/lib/agents/types";
import { SPECIALIST_COLOR, SPECIALIST_ICON } from "@/components/icons";

export const dynamic = "force-dynamic";
export const metadata = { title: "Dashboard · AFTERBELL" };

export default async function Dashboard() {
  const s = await session();
  if (!s) return null;
  const [m] = await Promise.all([marketsSnapshot()]);
  const counts = userCounts(s.address);
  const mine = runsFor(s.address, 6);
  const hs = hermesStatus();
  const pub = latestPublicRun();
  const pc = paymentConfig().public;
  const name = s.profile?.email?.split("@")[0] ?? (s.profile?.twitter ? `@${s.profile.twitter}` : "trader");
  return (
    <div className="ws">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "end", gap: 12, flexWrap: "wrap" }}>
        <div><div className="muted" style={{ fontSize: 14 }}>Welcome back, {name}</div><h1>What can you get out today?</h1></div>
        <span className="tag ok"><span className="status-dot succeeded" aria-hidden="true" />Robinhood Chain {m ? `block ${m.block.toLocaleString("en-US")}` : "mainnet"}</span>
      </div>

      <div className="stat-row">
        <div className="stat"><div className="v">{counts.runs}</div><div className="k">Your analyses</div></div>
        <div className="stat"><div className="v">{counts.watching}</div><div className="k">Active watches</div></div>
        <div className="stat"><div className="v">{counts.alerts}</div><div className="k">Unread alerts</div></div>
        <div className="stat"><div className="v">{m?.pools ?? "—"}</div><div className="k">Live stock-paired markets</div></div>
      </div>

      <Suspense fallback={<div className="skeleton" style={{ height: 150 }} />}><AnalyzeForm /></Suspense>

      <div className="grid-2">
        <section className="panel">
          <div className="panel-h"><h2>{mine.length ? "Your recent analyses" : "Latest public analysis"}</h2><Link className="dim" style={{ fontSize: 13 }} href="/app/runs">All runs</Link></div>
          <RunsList runs={mine.length ? mine : publicRuns(3)} />
        </section>
        <section className="panel">
          <div className="panel-h"><h2>Agents</h2><Link className="dim" style={{ fontSize: 13 }} href="/app/agents">How they work</Link></div>
          <div className="panel-b" style={{ display: "grid", gap: 12 }}>
            <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
              <img src="/logos/hermes.png" alt="" width={36} height={36} style={{ borderRadius: "50%", border: "1px solid var(--line-2)" }} />
              <div style={{ minWidth: 0 }}><div style={{ fontWeight: 500 }}>Hermes Agent · profile {hermesProfile()}</div><div className="dim mono" style={{ fontSize: 11.5, overflowWrap: "anywhere" }}>{hs.version ?? "Nous Research"}</div></div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0,1fr))", gap: 8 }}>
              {SPECIALISTS.map((sp) => { const I = SPECIALIST_ICON[sp]; return <div key={sp} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}><span className="agent-ico sm" style={{ color: SPECIALIST_COLOR[sp] }}><I /></span>{SPECIALIST_META[sp].title}</div>; })}
            </div>
            <div className="muted" style={{ fontSize: 13 }}>{hs.available ? "Each analysis runs six Hermes specialist processes plus a Hermes brief." : "Specialists run in-process; they move to Hermes as soon as a model key is added to the afterbell profile."}</div>
          </div>
        </section>
      </div>

      {pub && (
        <section className="window">
          <div className="window-bar">Latest specialist timeline · run {pub.run.id} · block {pub.report.pinned.block.toLocaleString("en-US")}</div>
          <AgentGantt tasks={pub.tasks} runStart={pub.run.started_at} runEnd={pub.run.finished_at} />
        </section>
      )}

      {m && (
        <section className="panel">
          <div className="panel-h"><h2>Deepest stock-paired markets</h2><Link className="dim" style={{ fontSize: 13 }} href="/app/markets">All {m.pools}</Link></div>
          <MarketsTable rows={m.rows.slice(0, 6)} analyzeHref="/app/analyze" />
        </section>
      )}

      <section className="panel panel-b" style={{ display: "flex", gap: 16, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
        <div><div style={{ fontWeight: 500 }}>Seven-day watch · {pc.price} {pc.tokenSymbol}</div><div className="muted" style={{ fontSize: 14 }}>Get alerted when your exit falls below a floor. Checked every {Math.round(pc.cadenceSec / 60)} minutes on {pc.networkName}.</div></div>
        <Link className="pill solid sm" href="/app/watch">Set up a watch</Link>
      </section>
    </div>
  );
}
