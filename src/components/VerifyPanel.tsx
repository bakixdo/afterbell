import { addrUrl, blockUrl, isoShort, short, txUrl } from "@/lib/format";

export interface VerifyFacts {
  title: string;
  network: { name: string; chainId: number };
  mode?: string;
  pinnedBlock: number;
  pinnedTimestamp: number;
  sources: { label: string; url: string }[];
  contracts: { label: string; address: string }[];
  txs: { label: string; hash: string }[];
  inputs: { label: string; value: string }[];
  executions?: { specialist: string; startedAt: string | null; finishedAt: string | null; executor: string }[];
  reproduce: string;
}

/** Compact "Verify this run" panel. Only public facts. */
export function VerifyPanel({ f }: { f: VerifyFacts }) {
  return (
    <section className="panel" aria-labelledby="verify-h" id="verify-run">
      <div className="panel-h">
        <h2 id="verify-h">Verify this run</h2>
        <span className="tag">{f.title}</span>
      </div>
      <div className="panel-b" style={{ display: "grid", gap: 18 }}>
        <dl className="kv">
          <dt>Network</dt><dd>{f.network.name} (chain {f.network.chainId})</dd>
          {f.mode && (<><dt>Executor</dt><dd>{f.mode}</dd></>)}
          <dt>Pinned block</dt><dd><a className="addr" href={blockUrl(f.pinnedBlock)} target="_blank" rel="noreferrer">{f.pinnedBlock.toLocaleString("en-US")}</a> <span className="dim">{isoShort(f.pinnedTimestamp)}</span></dd>
          {f.inputs.map((i) => (<FragmentKV key={i.label} k={i.label} v={i.value} />))}
        </dl>
        <div>
          <h3 style={{ fontSize: 13, fontWeight: 500, margin: "0 0 6px", color: "var(--silver)" }}>Contracts</h3>
          <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 4, fontSize: 13 }}>
            {f.contracts.map((c) => (<li key={c.label + c.address}><span className="dim">{c.label}</span> <a className="addr" href={addrUrl(c.address)} target="_blank" rel="noreferrer">{short(c.address, 6)}</a></li>))}
          </ul>
        </div>
        {f.txs.length > 0 && (
          <div>
            <h3 style={{ fontSize: 13, fontWeight: 500, margin: "0 0 6px", color: "var(--silver)" }}>Transactions</h3>
            <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 4, fontSize: 13 }}>
              {f.txs.map((t) => (<li key={t.hash}><span className="dim">{t.label}</span> <a className="addr" href={txUrl(t.hash)} target="_blank" rel="noreferrer">{short(t.hash, 6)}</a></li>))}
            </ul>
          </div>
        )}
        {f.executions && (
          <div className="scroll-x">
            <h3 style={{ fontSize: 13, fontWeight: 500, margin: "0 0 6px", color: "var(--silver)" }}>Specialist executions</h3>
            <table className="table">
              <thead><tr><th>Specialist</th><th>Executor</th><th>Started (UTC)</th><th>Finished</th></tr></thead>
              <tbody>
                {f.executions.map((e) => (
                  <tr key={e.specialist}><td>{e.specialist}</td><td>{e.executor}</td><td className="num">{e.startedAt?.slice(11, 23) ?? "—"}</td><td className="num">{e.finishedAt?.slice(11, 23) ?? "—"}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div>
          <h3 style={{ fontSize: 13, fontWeight: 500, margin: "0 0 6px", color: "var(--silver)" }}>Sources</h3>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: "var(--silver)" }}>
            {f.sources.map((s) => (<li key={s.url}><a href={s.url} target="_blank" rel="noreferrer">{s.label}</a></li>))}
          </ul>
        </div>
        <div>
          <h3 style={{ fontSize: 13, fontWeight: 500, margin: "0 0 6px", color: "var(--silver)" }}>Reproduce</h3>
          <pre className="mono" style={{ margin: 0, fontSize: 12, whiteSpace: "pre-wrap", background: "var(--ink)", border: "1px solid var(--line)", borderRadius: 4, padding: 10 }}>{f.reproduce}</pre>
        </div>
      </div>
    </section>
  );
}

function FragmentKV({ k, v }: { k: string; v: string }) {
  return (<><dt>{k}</dt><dd className="num">{v}</dd></>);
}
