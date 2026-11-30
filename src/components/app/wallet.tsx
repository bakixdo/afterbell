"use client";
import { createContext, useContext } from "react";
import type { EIP1193Provider } from "viem";

export interface WalletCtx {
  kind: "privy" | "injected";
  ready: boolean;
  /** primary wallet address available to sign (lowercase) */
  address: string | null;
  /** all wallets the client can sign with */
  addresses: string[];
  getProvider(address?: string | null): Promise<EIP1193Provider>;
  connect(): Promise<string | null>;
  logout(): Promise<void>;
  label: string | null;
}

export const WalletContext = createContext<WalletCtx | null>(null);
export function useWallet(): WalletCtx {
  const c = useContext(WalletContext);
  if (!c) throw new Error("useWallet outside AppProviders");
  return c;
}
