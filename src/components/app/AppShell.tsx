"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { IconAgents, IconAnalyze, IconBook, IconDashboard, IconLogout, IconMarkets, IconRuns, IconWatch } from "../icons";
import { useWallet } from "./wallet";
import { short } from "@/lib/format";

const NAV = [
  { href: "/app", label: "Dashboard", I: IconDashboard },
  { href: "/app/analyze", label: "Analyze", I: IconAnalyze },
  { href: "/app/markets", label: "Markets", I: IconMarkets },
  { href: "/app/runs", label: "Runs", I: IconRuns },
  { href: "/app/agents", label: "Agents", I: IconAgents },
  { href: "/app/watch", label: "Watch & alerts", I: IconWatch },
];

export function AppShell({ account, children }: { account: { label: string; method: string; wallets: string[] }; children: React.ReactNode }) {
  const path = usePathname();
  const w = useWallet();
  return (
    <div className="shell">
      <aside className="side" aria-label="App">
        {NAV.map(({ href, label, I }) => (
          <Link key={href} href={href} aria-current={(href === "/app" ? path === "/app" : path.startsWith(href)) ? "page" : undefined}><I /> {label}</Link>
        ))}
        <div className="grp">Favorites</div>
        <Link className="hide-m" href="/app/analyze?address=0x9b8537be0fd5cf9b2ad495c5a85130d5bae4769d&size=10000"><span style={{ width: 16, textAlign: "center" }}>●</span> RIPE / NVDA</Link>
        <Link className="hide-m" href="/replay"><span style={{ width: 16, textAlign: "center" }}>◐</span> Recorded replay</Link>
        <Link className="hide-m" href="/methodology"><IconBook /> Methodology</Link>
        <div className="foot">
          <div style={{ color: "var(--text)", overflowWrap: "anywhere" }}>{account.label.startsWith("0x") ? short(account.label, 4) : account.label}</div>
          <div className="dim">{account.method === "privy" ? "Logged in with Privy" : "Wallet session"}{account.wallets[0] ? ` · ${short(account.wallets[0], 4)}` : ""}</div>
          <button className="linkish" style={{ display: "inline-flex", gap: 6, alignItems: "center", textDecoration: "none", justifySelf: "start" }} onClick={() => w.logout()}><IconLogout size={14} /> Log out</button>
        </div>
      </aside>
      <div className="shell-main">{children}</div>
    </div>
  );
}
