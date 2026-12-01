"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Mark } from "./Mark";
import { XLogo } from "./icons";
import { SITE } from "@/lib/site";
import { CopyCA } from "./CopyCA";

const LINKS = [
  { href: "/#replay", label: "Replay" },
  { href: "/agents", label: "Agents" },
  { href: "/elysium", label: "Elysium" },
  { href: "/markets", label: "Markets" },
  { href: "/#watch", label: "Watch" },
  { href: "/docs", label: "Docs" },
  { href: "/methodology", label: "Methodology" },
  { href: "/#faq", label: "FAQ" },
];

export function TopBar() {
  const path = usePathname();
  const inApp = path.startsWith("/app");
  return (
    <header className="topbar">
      <div className={inApp ? undefined : "frame"} style={inApp ? undefined : { borderBottom: 0 }}>
        <div className="nav">
          <Link href="/" className="brand" aria-label="AFTERBELL home"><Mark size={24} /> <span className="brand-word">AFTERBELL</span></Link>
          <nav aria-label="Primary" className="nav-links">
            {LINKS.map((l) => <Link key={l.href} href={l.href} aria-current={path === l.href ? "page" : undefined}>{l.label}</Link>)}
          </nav>
          <div className="nav-right">
            <CopyCA />
            <a className="icon-btn" href={SITE.xUrl} target="_blank" rel="noreferrer" aria-label="AFTERBELL on X"><XLogo /></a>
            {inApp ? null : <Link className="pill ghost sm" href="/app">Launch app <span className="chev" aria-hidden="true">»</span></Link>}
          </div>
          {!inApp && <><span className="xh bl" /><span className="xh br" /></>}
        </div>
      </div>
    </header>
  );
}
