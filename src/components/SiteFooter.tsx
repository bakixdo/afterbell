import Link from "next/link";
import { Mark } from "./Mark";
import { XLogo } from "./icons";
import { SITE } from "@/lib/site";
import { CopyCA } from "./CopyCA";

export function SiteFooter() {
  return (
    <footer className="footer">
      <div className="footer-grid">
        <div>
          <Link href="/" className="brand"><Mark size={24} /> AFTERBELL</Link>
          <p className="muted" style={{ maxWidth: "30ch", fontSize: 14, marginTop: 14 }}>Six Hermes agents that tell you what a position can actually exit for. Robinhood Chain and Elysium.</p>
          <a className="icon-btn" style={{ marginTop: 8 }} href={SITE.xUrl} target="_blank" rel="noreferrer" aria-label="AFTERBELL on X"><XLogo /></a>
        </div>
        <div><h3>Product</h3><ul><li><Link href="/app">Launch app</Link></li><li><Link href="/#replay">Replay</Link></li><li><Link href="/elysium">Elysium exit checker</Link></li><li><Link href="/markets">Markets</Link></li><li><Link href="/#watch">Seven-day watch</Link></li></ul></div>
        <div><h3>Agents</h3><ul><li><Link href="/docs">Documentation</Link></li><li><Link href="/agents">How the agents work</Link></li><li><a href={SITE.hermesUrl} target="_blank" rel="noreferrer">Hermes Agent docs</a></li><li><Link href="/methodology">Methodology</Link></li></ul></div>
        <div><h3>Data</h3><ul><li><a href="https://docs.robinhood.com/chain/" target="_blank" rel="noreferrer">Robinhood Chain</a></li><li><a href="https://docs.chain.link/data-feeds/tokenized-equity-feeds/robinhood" target="_blank" rel="noreferrer">Chainlink feeds</a></li><li><a href={SITE.explorer} target="_blank" rel="noreferrer">Blockscout explorer</a></li><li><a href="https://elysium.kinetiq.xyz/docs/connecting-to-elysium" target="_blank" rel="noreferrer">Elysium</a></li></ul></div>
      </div>
      <div className="footer-ca"><span className="footer-ca-k">Contract address</span><CopyCA full /></div>
      <div className="footer-base"><span>© 2026 AFTERBELL. All rights reserved. AFTERBELL reads public Robinhood Chain and Elysium data.</span><span>Built on Robinhood Chain · Live on Elysium · Powered by Hermes Agent</span></div>
    </footer>
  );
}
