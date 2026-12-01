"use client";
import { useState } from "react";

type Route = { id: string; label: string; ok: boolean; amountOutFormatted: string | null; error: string | null; hooks: string[] };
type Result = {
  chain: { name: string; id: number; explorer: string };
  token: { address: string; symbol: string; name: string };
  quote: { symbol: string };
  size: string; block: number; blockTimestamp: number; checkedAt: string;
  routes: Route[];
  best: null | { label: string; amountOutFormatted: string; hooks: string[]; simulation: { status: string; reason: string | null; method: string }; gas: { costUsd: string | null; units: string } | null };
  links: { block: string; token: string };
  notes: string[];
};

const ENGINE = (process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/+$/, "");
const SIM_LABEL: Record<string, string> = { "simulation-verified": "Simulation-verified", "simulation-mismatch": "Simulation mismatch", "simulation-unavailable": "Quote only (not simulated)" };

export function ChainExitChecker({ chain, example }: { chain: string; example: { address: string; size: string; label: string } }) {
  const [token, setToken] = useState("");
  const [size, setSize] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<Result | null>(null);

  async function run(t: string, s: string) {
    setBusy(true); setErr(null); setRes(null);
    try {
      const r = await fetch(`${ENGINE}/api/public/exit?chain=${encodeURIComponent(chain)}&token=${encodeURIComponent(t)}&size=${encodeURIComponent(s)}`, { cache: "no-store" });
      const j = await r.json().catch(() => ({ error: "The engine returned an unreadable answer." }));
      if (!r.ok) setErr(j.error || `Check failed (${r.status}).`);
      else setRes(j as Result);
    } catch {
      setErr("Could not reach the AFTERBELL engine. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="cx">
      <form className="h2-form cx-form" onSubmit={(e) => { e.preventDefault(); run(token, size); }} aria-label="Check an exit">
        <label className="sr-only" htmlFor="cx-token">Token address</label>
        <input id="cx-token" className="mono" placeholder="0x… token on Elysium" required pattern="^0x[0-9a-fA-F]{40}$" title="A 0x… contract address (42 characters)" value={token} onChange={(e) => setToken(e.target.value)} spellCheck={false} autoComplete="off" />
        <label className="sr-only" htmlFor="cx-size">Size</label>
        <input id="cx-size" className="mono" placeholder="Size" required inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value)} autoComplete="off" />
        <button className="pill solid" type="submit" disabled={busy}>{busy ? "Reading the chain…" : <>Check exit <span className="chev" aria-hidden="true">»</span></>}</button>
      </form>
      <p className="cx-try">
        Try it: <button type="button" className="linkish" disabled={busy} onClick={() => { setToken(example.address); setSize(example.size); run(example.address, example.size); }}>{example.label}</button>
      </p>
      {busy && <p className="dim cx-wait" role="status">Quoting every official Uniswap V2, V3 and V4 route at one block, then executing the best one. The first check of a token can take up to a minute on the public RPC.</p>}
      {err && <p className="err" role="alert">{err}</p>}
      {res && (
        <div className="cx-out" aria-live="polite">
          {res.best ? (
            <div className="cx-head">
              <div className="cx-k">Selling {res.size} {res.token.symbol} on {res.chain.name} returns</div>
              <div className="cx-big mono">{res.best.amountOutFormatted} <span>{res.quote.symbol}</span></div>
              <div className="cx-tags">
                <span className={`tag ${res.best.simulation.status === "simulation-verified" ? "ok" : ""}`}>{SIM_LABEL[res.best.simulation.status] ?? res.best.simulation.status}</span>
                <a className="tag" href={res.links.block} target="_blank" rel="noreferrer">Block {res.block.toLocaleString("en-US")}</a>
                <span className="tag">Chain {res.chain.id}</span>
                {res.best.gas?.costUsd && <span className="tag">Gas ≈ ${res.best.gas.costUsd}</span>}
                {res.best.hooks.length > 0 && <span className="tag cx-hook" title={res.best.hooks.join(", ")}>Uses a pool with a hook</span>}
              </div>
              <p className="dim cx-route">Best route: {res.best.label}. {res.best.simulation.method}.{res.best.simulation.reason ? ` ${res.best.simulation.reason}.` : ""}</p>
            </div>
          ) : (
            <p className="err">No official route from {res.token.symbol} to {res.quote.symbol} returned a quote at this size. See each route below.</p>
          )}
          <h3 className="cx-rh">Every route checked <span className="dim">({res.quote.symbol} out)</span></h3>
          <ul className="cx-routes">
            {[...res.routes].sort((a, b) => (a.ok === b.ok ? Number(b.amountOutFormatted ?? 0) - Number(a.amountOutFormatted ?? 0) : a.ok ? -1 : 1)).map((r) => (
              <li key={r.id} className={r.ok ? "" : "off"}>
                <span className="cx-rl">{r.label}{!r.ok && <small>{r.error}</small>}</span>
                <span className="mono cx-ra">{r.ok ? r.amountOutFormatted : "—"}</span>
              </li>
            ))}
          </ul>
          <ul className="dim cx-notes">{res.notes.map((n) => <li key={n}>{n}</li>)}</ul>
          <p className="dim cx-notes">Token: <a href={res.links.token} target="_blank" rel="noreferrer" className="mono">{res.token.address}</a> · checked {res.checkedAt.slice(11, 19)} UTC</p>
        </div>
      )}
    </div>
  );
}
