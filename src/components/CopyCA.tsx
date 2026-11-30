"use client";
import { useEffect, useRef, useState } from "react";
import { SITE } from "@/lib/site";

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // clipboard API unavailable (http, older browsers): fall back to a hidden textarea
    const ta = document.createElement("textarea");
    ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  }
}

/** $AFTERBELL contract address with one-click copy. `full` shows the whole address (footer). */
export function CopyCA({ full = false }: { full?: boolean }) {
  const { ticker, ca } = SITE.token;
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  if (!ca) return null;
  const onCopy = async () => {
    if (await copyText(ca)) {
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1600);
    }
  };
  return (
    <button type="button" className={`ca-chip${full ? " full" : ""}${copied ? " copied" : ""}`} onClick={onCopy}
      aria-label={`Copy ${ticker} contract address ${ca}`} title={`Copy ${ca}`}>
      <span className="ca-ticker">{ticker}</span>
      <span className="ca-addr">{full ? ca : short(ca)}</span>
      <span className="ca-icon" aria-hidden="true">
        {copied
          ? <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.2 4.2L19 7" /></svg>
          : <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="11" height="11" rx="2.5" /><path d="M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15" /></svg>}
      </span>
      <span className="sr-only" aria-live="polite">{copied ? "Copied" : ""}</span>
    </button>
  );
}
