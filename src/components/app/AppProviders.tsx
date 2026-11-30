"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { PrivyProvider, usePrivy, useWallets, useIdentityToken } from "@privy-io/react-auth";
import type { EIP1193Provider } from "viem";
import { WalletContext, type WalletCtx } from "./wallet";

export interface PaymentChainInfo { id: number; name: string; rpc: string; explorer: string }


async function logoutServer() {
  await fetch("/api/auth/logout", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => {});
}

/** Bridges Privy state into the wallet context and exchanges Privy tokens for an AFTERBELL session. */
function PrivyBridge({ hasSession, children }: { hasSession: boolean; children: React.ReactNode }) {
  const router = useRouter();
  const { ready, authenticated, login, logout, user, getAccessToken } = usePrivy();
  const { identityToken } = useIdentityToken();
  const { wallets } = useWallets();
  const exchanging = useRef(false);

  useEffect(() => {
    if (!ready || !authenticated || hasSession || exchanging.current) return;
    exchanging.current = true;
    (async () => {
      const accessToken = await getAccessToken();
      const r = await fetch("/api/auth/privy", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accessToken, identityToken }) });
      exchanging.current = false;
      if (r.ok) router.refresh();
    })();
  }, [ready, authenticated, hasSession, getAccessToken, identityToken, router]);

  const value = useMemo<WalletCtx>(() => {
    const addrs = wallets.filter((w) => w.address).map((w) => w.address.toLowerCase());
    return {
      kind: "privy",
      ready,
      address: addrs[0] ?? null,
      addresses: addrs,
      async getProvider(address) {
        const w = wallets.find((x) => !address || x.address.toLowerCase() === address.toLowerCase()) ?? wallets[0];
        if (!w) throw new Error("No wallet is available. Connect or create one from your account.");
        return (await w.getEthereumProvider()) as unknown as EIP1193Provider;
      },
      async connect() {
        if (!authenticated) login();
        return addrs[0] ?? null;
      },
      async logout() {
        await logoutServer();
        await logout();
        router.push("/");
        router.refresh();
      },
      label: user?.email?.address ?? (user?.twitter?.username ? `@${user.twitter.username}` : addrs[0] ?? null),
    };
  }, [wallets, ready, authenticated, login, logout, router, user]);

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

/** Browser-wallet bridge (used only until Privy is configured). */
function InjectedBridge({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [addrs, setAddrs] = useState<string[]>([]);
  useEffect(() => {
    // pick up accounts the wallet has already authorized (no prompt)
    const eth = window.ethereum as EIP1193Provider | undefined;
    eth?.request({ method: "eth_accounts" }).then((a) => setAddrs((a as string[]).map((x) => x.toLowerCase()))).catch(() => {});
  }, []);
  const connect = useCallback(async () => {
    const eth = window.ethereum as EIP1193Provider | undefined;
    if (!eth) throw new Error("No browser wallet found.");
    const a = (await eth.request({ method: "eth_requestAccounts" })) as string[];
    const l = a.map((x) => x.toLowerCase());
    setAddrs(l);
    return l[0] ?? null;
  }, []);
  const value = useMemo<WalletCtx>(() => ({
    kind: "injected", ready: true, address: addrs[0] ?? null, addresses: addrs,
    async getProvider() { const eth = window.ethereum as EIP1193Provider | undefined; if (!eth) throw new Error("No browser wallet found."); return eth; },
    connect,
    async logout() { await logoutServer(); router.push("/"); router.refresh(); },
    label: addrs[0] ?? null,
  }), [addrs, connect, router]);
  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

/** Login methods shown in the Privy modal. Each one must also be enabled in the Privy dashboard,
 *  or the modal errors when it is picked. Set NEXT_PUBLIC_PRIVY_LOGIN_METHODS, e.g. "email,wallet,twitter,google". */
const KNOWN_METHODS = ["email", "wallet", "twitter", "google", "sms", "discord", "github", "apple", "farcaster", "passkey"] as const;
type LoginMethod = (typeof KNOWN_METHODS)[number];
const LOGIN_METHODS: LoginMethod[] = (() => {
  const want = (process.env.NEXT_PUBLIC_PRIVY_LOGIN_METHODS || "email,wallet").split(",").map((m) => m.trim().toLowerCase());
  const ok = want.filter((m): m is LoginMethod => (KNOWN_METHODS as readonly string[]).includes(m));
  return ok.length ? ok : ["email", "wallet"];
})();

export function AppProviders({ privyAppId, paymentChain, hasSession, children }: { privyAppId: string | null; paymentChain: PaymentChainInfo; hasSession: boolean; children: React.ReactNode }) {
  if (!privyAppId) return <InjectedBridge>{children}</InjectedBridge>;
  const chain = {
    id: paymentChain.id, name: paymentChain.name, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [paymentChain.rpc] } },
    blockExplorers: paymentChain.explorer ? { default: { name: "Explorer", url: paymentChain.explorer } } : undefined,
  };
  return (
    <PrivyProvider
      appId={privyAppId}
      config={{
        appearance: { theme: "dark", accentColor: "#d8b66e", logo: "/logos/afterbell.svg", landingHeader: "Log in to AFTERBELL", loginMessage: "Six Hermes agents, one verified exit." },
        loginMethods: LOGIN_METHODS,
        embeddedWallets: { ethereum: { createOnLogin: "users-without-wallets" } },
        defaultChain: chain,
        supportedChains: [chain],
      }}
    >
      <PrivyBridge hasSession={hasSession}>{children}</PrivyBridge>
    </PrivyProvider>
  );
}
