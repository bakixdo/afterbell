"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import { createSiweMessage } from "viem/siwe";
import { toHex, type Hex } from "viem";
import { Mark } from "../Mark";
import { useWallet } from "./wallet";

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="login-wrap">
      <div className="login-card">
        <div style={{ display: "inline-grid", placeItems: "center", width: 56, height: 56, borderRadius: 16, border: "1px solid var(--line-2)", background: "#000" }}><Mark size={30} /></div>
        {children}
      </div>
    </div>
  );
}

function PrivyLogin() {
  const { ready, authenticated, login } = usePrivy();
  return (
    <Shell>
      <h1>Log in to AFTERBELL</h1>
      <p>Use email, X, Google or a wallet. Your analyses, watches and alerts stay private to your account.</p>
      <button className="pill solid" style={{ width: "100%" }} onClick={() => login()} disabled={!ready || authenticated}>
        {!ready ? "Loading…" : authenticated ? "Signing you in…" : "Log in"}
      </button>
      <p className="dim" style={{ fontSize: 12.5, margin: "18px 0 0" }}>Secured by Privy. Analysis is read-only; AFTERBELL never asks to move the tokens you analyze.</p>
    </Shell>
  );
}

function DevLogin({ paymentChainId }: { paymentChainId: number }) {
  const w = useWallet();
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true); setMsg(null);
    try {
      const a = await w.connect();
      if (!a) throw new Error("No wallet connected.");
      const { nonce } = await fetch("/api/auth/nonce").then((r) => r.json());
      const message = createSiweMessage({ domain: location.host, address: a as Hex, statement: "Log in to AFTERBELL.", uri: location.origin, version: "1", chainId: paymentChainId, nonce });
      const provider = await w.getProvider(a);
      const signature = (await provider.request({ method: "personal_sign", params: [toHex(message), a as Hex] })) as Hex;
      const r = await fetch("/api/auth/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, signature }) });
      if (!r.ok) throw new Error((await r.json()).error || "Login failed");
      router.refresh();
    } catch (e) {
      setMsg((e as Error).message.split("\n")[0]);
      setBusy(false);
    }
  }
  return (
    <Shell>
      <h1>Log in to AFTERBELL</h1>
      <p>Privy login activates as soon as the app ID is added. Until then, log in with a browser wallet.</p>
      <button className="pill solid" style={{ width: "100%" }} onClick={go} disabled={busy}>{busy ? "Waiting for your wallet…" : "Continue with browser wallet"}</button>
      {msg && <p className="dim" role="status" style={{ fontSize: 13, margin: "16px 0 0" }}>{msg}</p>}
    </Shell>
  );
}

export function LoginScreen({ privy, paymentChainId }: { privy: boolean; paymentChainId: number }) {
  return privy ? <PrivyLogin /> : <DevLogin paymentChainId={paymentChainId} />;
}
