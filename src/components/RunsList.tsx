import Link from "next/link";
import type { RunListItem } from "@/server/userData";
import { short, usdg } from "@/lib/format";

export function RunsList({ runs, empty }: { runs: RunListItem[]; empty?: React.ReactNode }) {
  if (!runs.length) return <div className="panel-b muted">{empty ?? "No analyses yet."}</div>;
  return (
    <div className="scroll-x">
      <table className="table">
        <thead><tr><th>Market</th><th className="r">Estimated exit</th><th>Status</th><th>Agents</th><th className="r">Block</th><th>Started</th></tr></thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.id}>
              <td><Link href={`/app/runs/${r.id}`} style={{ fontWeight: 500, textDecoration: "none" }}>{r.market ?? short(r.input.address, 4)}</Link><div className="dim" style={{ fontSize: 12 }}>{r.input.size} tokens{r.kind === "watch-investigation" ? " · watch alert" : ""}{r.isPublic ? " · public example" : ""}</div></td>
              <td className="r num">{r.exit ? `${usdg(r.exit)} USDG` : "—"}{r.exitStatus === "simulation-verified" && <div className="up" style={{ fontSize: 11.5 }}>simulation-verified</div>}</td>
              <td><span className={`tag ${r.status === "succeeded" ? "ok" : r.status === "running" || r.status === "queued" ? "warn" : ""}`}>{r.status}</span></td>
              <td className="muted" style={{ fontSize: 13 }}>{r.mode === "hermes" ? "Hermes" : "In-process"}</td>
              <td className="r num">{r.block?.toLocaleString("en-US") ?? "—"}</td>
              <td className="num dim" style={{ fontSize: 12.5 }}>{r.created_at.replace("T", " ").slice(0, 16)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
