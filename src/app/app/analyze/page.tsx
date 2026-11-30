import { Suspense } from "react";
import Link from "next/link";
import { AnalyzeForm } from "@/components/AnalyzeForm";
import { StatusStrip } from "@/components/StatusStrip";

export const metadata = { title: "Analyze a position · AFTERBELL" };

export default function AppPage() {
  return (
    <div className="ws">
      <h1 id="analyze-h">What could you get out of this position?</h1>
      <p className="silver" style={{ margin: 0, maxWidth: "60ch" }}>Paste a token or pool and your size. AFTERBELL pins the latest Robinhood Chain block, quotes every supported route into USDG, simulates the best one against the real pools, and shows what changed.</p>
      <StatusStrip />
      <Suspense fallback={<div className="skeleton" style={{ height: 160 }} />}>
        <AnalyzeForm />
      </Suspense>
      <div className="cols">
        <div><h3>Read-only</h3><p>The app never asks to approve or move the token you are analyzing. Analysis needs no wallet.</p></div>
        <div><h3>Supported today</h3><p>Uniswap V2 pools on Robinhood Chain that pair a token with a registered Robinhood Stock Token, exiting to USDG through Uniswap V2 and V3.</p></div>
        <div><h3>Prefer history?</h3><p><Link href="/replay">Replay a recorded week</Link> of RIPE/NVDA, block by block.</p></div>
      </div>
    </div>
  );
}
