"use client";
import { useEffect, useState } from "react";
import { ago } from "@/lib/format";

interface Status {
  rpc: { ok: boolean; block?: number; ageSec?: number; latencyMs?: number; error?: string; endpoint: string };
  rhj: { ok: boolean };
  hermes: { available: boolean; reasons: string[]; version: string | null };
  worker: { alive: boolean; lastBeatSecAgo: number | null };
  payment: { chainId: number; networkName: string; configured: boolean };
}

export function StatusStrip() {
  const [s, setS] = useState<Status | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let on = true;
    const load = () => fetch("/api/status").then((r) => r.json()).then((j) => on && setS(j)).catch(() => on && setErr(true));
    load();
    const t = setInterval(load, 20_000);
    return () => { on = false; clearInterval(t); };
  }, []);
  if (err) return <div className="notice bad" role="status">Source status unavailable. The server could not be reached.</div>;
  if (!s) return <div className="skeleton" style={{ height: 44 }} aria-label="Loading source status" />;
  const items = [
    { k: "Mainnet RPC", ok: s.rpc.ok, v: s.rpc.ok ? `block ${s.rpc.block?.toLocaleString("en-US")}, ${ago(s.rpc.ageSec ?? 0)} old` : `unreachable: ${s.rpc.error}` },
    { k: "Stock Token registry", ok: s.rhj.ok, v: s.rhj.ok ? "live" : "using bundled snapshot" },
    { k: "Hermes", ok: s.hermes.available, v: s.hermes.available ? `ready${s.hermes.version ? ` (${s.hermes.version})` : ""}` : "not configured, deterministic specialists will run" },
    { k: "Watch worker", ok: s.worker.alive, v: s.worker.alive ? "running" : "not running" },
    { k: "Payments", ok: s.payment.configured, v: `${s.payment.networkName} (${s.payment.chainId})${s.payment.configured ? "" : ", not configured"}` },
  ];
  return (
    <ul aria-label="Source status" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexWrap: "wrap", gap: 8 }}>
      {items.map((i) => (
        <li key={i.k} className={`tag ${i.ok ? "ok" : "warn"}`} title={i.k === "Hermes" && !s.hermes.available ? s.hermes.reasons.join(" ") : undefined}>
          <span style={{ color: "var(--silver)" }}>{i.k}:</span> {i.v}
        </li>
      ))}
    </ul>
  );
}
