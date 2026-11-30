/** Injected EIP-1193 wallet for browser tests, backed by a local test key and the payment RPC. */
import type { Page } from "@playwright/test";
import { createPublicClient, createWalletClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

export async function injectWallet(page: Page, key: Hex, rpc: string, chainId: number) {
  const account = privateKeyToAccount(key);
  const chain = { id: chainId, name: "test", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } } as const;
  const wallet = createWalletClient({ account, chain, transport: http(rpc) });
  const pub = createPublicClient({ chain, transport: http(rpc) });
  let walletChain = chainId;
  await page.exposeFunction("__walletRequest", async (method: string, params: unknown[]) => {
    switch (method) {
      case "eth_requestAccounts":
      case "eth_accounts":
        return [account.address];
      case "eth_chainId":
        return "0x" + walletChain.toString(16);
      case "wallet_switchEthereumChain":
        walletChain = parseInt((params[0] as { chainId: string }).chainId, 16);
        return null;
      case "personal_sign":
        return account.signMessage({ message: { raw: params[0] as Hex } });
      case "eth_signTypedData_v4": {
        const td = JSON.parse(params[1] as string);
        delete td.types.EIP712Domain;
        return account.signTypedData(td);
      }
      case "eth_sendTransaction": {
        const tx = params[0] as { to: Hex; data: Hex; value?: Hex; gas?: Hex };
        return wallet.sendTransaction({ to: tx.to, data: tx.data, value: tx.value ? BigInt(tx.value) : undefined });
      }
      default:
        return pub.request({ method: method as never, params: params as never });
    }
  });
  await page.addInitScript(() => {
    (window as unknown as { ethereum: unknown }).ethereum = {
      isMetaMask: false,
      request: ({ method, params }: { method: string; params?: unknown[] }) => (window as unknown as { __walletRequest: (m: string, p: unknown[]) => Promise<unknown> }).__walletRequest(method, params ?? []),
      on: () => {},
      removeListener: () => {},
    };
  });
  return account.address;
}
