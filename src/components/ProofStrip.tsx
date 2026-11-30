/**
 * "Verify it yourself": the strongest public facts about AFTERBELL, each one a link to
 * where anyone (a person or a scanner) can check it. Server-rendered from live state —
 * a tile only claims what the data in front of it proves.
 */
import Link from "next/link";
import { short } from "@/lib/format";

export interface ProofFacts {
  chain: { id: number; name: string; explorer: string; block: number | null };
  contract: { address: string; network: string; chainId: number; explorer: string; token: string; price: string; verifiedUrl: string | null; match: string | null } | null;
  run: { id: string; sixAgents: boolean; model: string | null; passed: number; total: number; block: number; exitUsdg: string | null } | null;
  githubUrl: string;
  engine: { online: boolean; asOf: string | null };
}

export function ProofStrip({ f }: { f: ProofFacts }) {
  return (
    <section className="proofstrip" aria-labelledby="proof-h">
      <div className="proofstrip-h">
        <h2 id="proof-h">Verify it yourself</h2>
        <p>
          {f.engine.online ? "Every claim below links to a public source. No screenshots, no trust required."
            : `The live engine is offline right now. Showing the last verified state${f.engine.asOf ? ` from ${f.engine.asOf.slice(0, 16).replace("T", " ")} UTC` : ""}; every link still points to a public source.`}
        </p>
      </div>
      <div className="proofstrip-grid">
        {f.contract && (
          <article className="ptile">
            <p className="ptile-k">Live contract · {f.contract.network}</p>
            <a className="ptile-v addr" href={`${f.contract.explorer}/address/${f.contract.address}`} target="_blank" rel="noreferrer">{short(f.contract.address, 6)}</a>
            <p className="ptile-d">Watch payments in {f.contract.token}, {f.contract.price} {f.contract.token} per watch, paid straight to the treasury.</p>
            {f.contract.verifiedUrl && (
              <a className="ptile-badge ok" href={f.contract.verifiedUrl} target="_blank" rel="noreferrer">✓ Source verified{f.contract.match === "exact_match" ? " · exact match" : ""}</a>
            )}
          </article>
        )}
        {f.run && (
          <article className="ptile">
            <p className="ptile-k">{f.run.sixAgents ? "Six AI agents, recorded" : "Latest verified run"}</p>
            <a className="ptile-v" href="#verify">{f.run.passed}/{f.run.total} checks</a>
            <p className="ptile-d">
              {f.run.sixAgents ? `Six separate Hermes agent processes${f.run.model ? ` on ${f.run.model}` : ""}` : "Deterministic run"} at block {f.run.block.toLocaleString("en-US")}
              {f.run.exitUsdg ? `, real exit ${f.run.exitUsdg} USDG.` : "."}
            </p>
            <a className={`ptile-badge ${f.run.passed === f.run.total ? "ok" : ""}`} href="#verify">See every block, contract and transaction ›</a>
          </article>
        )}
        <article className="ptile">
          <p className="ptile-k">Reads mainnet live</p>
          {f.chain.block ? (
            <a className="ptile-v" href={`${f.chain.explorer}/block/${f.chain.block}`} target="_blank" rel="noreferrer">#{f.chain.block.toLocaleString("en-US")}</a>
          ) : <span className="ptile-v">{f.chain.name}</span>}
          <p className="ptile-d">{f.chain.name} (chain {f.chain.id}). Assets matched by contract address, never by symbol.</p>
          <Link className="ptile-badge" href="/methodology">How every number is computed ›</Link>
        </article>
        {f.githubUrl && (
          <article className="ptile">
            <p className="ptile-k">Open source</p>
            <a className="ptile-v" href={f.githubUrl} target="_blank" rel="noreferrer">GitHub</a>
            <p className="ptile-d">Agents, pricing, contracts and tests. Re-derive the recorded week offline with one command.</p>
            <a className="ptile-badge" href={f.githubUrl} target="_blank" rel="noreferrer">Read the code ›</a>
          </article>
        )}
      </div>
    </section>
  );
}
