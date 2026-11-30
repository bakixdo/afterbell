import Link from "next/link";
import { session } from "@/server/http";
import { runsFor, publicRuns } from "@/server/userData";
import { RunsList } from "@/components/RunsList";
export const dynamic = "force-dynamic";
export const metadata = { title: "Runs · AFTERBELL" };
export default async function RunsPage() {
  const s = await session();
  if (!s) return null;
  const mine = runsFor(s.address, 50);
  return (
    <div className="ws">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "end", gap: 12, flexWrap: "wrap" }}>
        <h1>Runs</h1>
        <Link className="pill solid sm" href="/app/analyze">New analysis</Link>
      </div>
      <section className="panel"><div className="panel-h"><h2>Your analyses</h2><span className="dim" style={{ fontSize: 12 }}>{mine.length} runs</span></div><RunsList runs={mine} empty={<>No analyses yet. <Link href="/app/analyze">Run your first one</Link>.</>} /></section>
      <section className="panel"><div className="panel-h"><h2>Public example runs</h2></div><RunsList runs={publicRuns(10)} /></section>
    </div>
  );
}
