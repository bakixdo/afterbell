import { expect, type Page } from "@playwright/test";
import type { Hex } from "viem";
import { injectWallet } from "./wallet";

/** Log in through the app's login screen (dev wallet fallback when Privy is not configured). */
export async function loginWithWallet(page: Page, key: Hex) {
  const cfg = await (await page.request.get("/api/watch/config")).json();
  const addr = await injectWallet(page, key, cfg.walletRpcUrl, cfg.chainId);
  await page.goto("/app");
  const me = await (await page.request.get("/api/auth/me")).json();
  if (!me.session) {
    await page.getByRole("button", { name: "Continue with browser wallet" }).click();
    await expect(page.getByRole("navigation", { name: "App" }).or(page.locator(".side"))).toBeVisible({ timeout: 30_000 });
  }
  return { addr, cfg };
}
