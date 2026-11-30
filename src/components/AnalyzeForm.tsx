"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

const DEMO = { address: "0x9b8537be0fd5cf9b2ad495c5a85130d5bae4769d", size: "10000" };

export function AnalyzeForm() {
  const router = useRouter();
  const sp = useSearchParams();
  const [address, setAddress] = useState(sp.get("address") ?? "");
  const [size, setSize] = useState(sp.get("size") ?? "");
  const [err, setErr] = useState<{ field?: "address" | "size"; msg: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const a = address.trim();
    const s = size.replace(/[,_\s]/g, "");
    if (!/^0x[0-9a-fA-F]{40}$/.test(a)) return setErr({ field: "address", msg: "Paste a 0x address with 40 hex characters: a token or its Uniswap V2 pool." });
    if (!/^\d+(\.\d+)?$/.test(s) || Number(s) <= 0) return setErr({ field: "size", msg: "Enter how many tokens you hold, for example 10000." });
    setBusy(true);
    try {
      const r = await fetch("/api/runs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address: a, size: s }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Could not start the analysis");
      router.push(`/app/runs/${j.id}`);
    } catch (e2) {
      setErr({ msg: (e2 as Error).message });
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="panel panel-b" style={{ display: "grid", gap: 14 }} aria-labelledby="analyze-h">
      <div className="form-grid">
        <div className="field">
          <label htmlFor="address">Token or pool address</label>
          <input id="address" name="address" autoComplete="off" spellCheck={false} placeholder="0x…" value={address} onChange={(e) => { setAddress(e.target.value); setErr(null); }} aria-invalid={err?.field === "address"} aria-describedby="address-hint address-err" className="mono" />
          <span id="address-hint" className="hint">A token paired with a Robinhood Stock Token, or the Uniswap V2 pool itself.</span>
          {err?.field === "address" && <span id="address-err" className="error" role="alert">{err.msg}</span>}
        </div>
        <div className="field">
          <label htmlFor="size">Position size</label>
          <input id="size" name="size" inputMode="decimal" autoComplete="off" placeholder="10000" value={size} onChange={(e) => { setSize(e.target.value); setErr(null); }} aria-invalid={err?.field === "size"} aria-describedby="size-err" className="mono" />
          <span className="hint">Tokens you hold. Nothing is signed.</span>
          {err?.field === "size" && <span id="size-err" className="error" role="alert">{err.msg}</span>}
        </div>
        <button className="btn primary" type="submit" disabled={busy} style={{ marginBottom: 22 }}>{busy ? "Starting…" : "Estimate my exit"}</button>
      </div>
      {err && !err.field && <p className="err" role="alert" style={{ margin: 0 }}>{err.msg}</p>}
      <p className="dim" style={{ margin: 0, fontSize: 13 }}>
        No address handy? <button type="button" className="linkish" onClick={() => { setAddress(DEMO.address); setSize(DEMO.size); }}>Use the RIPE/NVDA pool from the replay</button>.
      </p>
    </form>
  );
}
