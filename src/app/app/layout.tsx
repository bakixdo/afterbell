import { session } from "@/server/http";
import { PRIVY_APP_ID, privyConfigured } from "@/server/privy";
import { paymentConfig } from "@/lib/payments/config";
import { AppProviders } from "@/components/app/AppProviders";
import { AppShell } from "@/components/app/AppShell";
import { LoginScreen } from "@/components/app/LoginScreen";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await session();
  const pc = paymentConfig().public;
  const privy = privyConfigured();
  return (
    <AppProviders privyAppId={privy ? PRIVY_APP_ID : null} hasSession={!!s} paymentChain={{ id: pc.chainId, name: pc.networkName, rpc: pc.walletRpcUrl, explorer: pc.explorer }}>
      {s ? (
        <AppShell account={{ label: s.profile?.email ?? (s.profile?.twitter ? `@${s.profile.twitter}` : s.wallets[0] ?? s.subject), method: s.authMethod, wallets: s.wallets }}>{children}</AppShell>
      ) : (
        <LoginScreen privy={privy} paymentChainId={pc.chainId} />
      )}
    </AppProviders>
  );
}
