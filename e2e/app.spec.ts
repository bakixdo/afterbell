import { expect, test } from "@playwright/test";
import { createPublicClient, http, parseAbi } from "viem";
import { loginWithWallet } from "./login";

// Hardhat public test keys (local dev chain only)
const ANALYST = "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba" as const;
const PAYER = "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6" as const;

test.describe("landing", () => {
  test("hero: two boxes, live chip, real run replay, start form, X link", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto("/");
    const h1 = page.getByRole("heading", { level: 1 });
    await expect(h1).toContainText("Six agents work your position.");
    await expect(h1).toContainText("You get the real exit.");
    await expect(page.locator(".hero-live")).toContainText(/block [\d,]+/);
    await expect(page.locator(".hr-step")).toHaveCount(6);
    await expect(page.locator(".hr-step.done")).toHaveCount(6, { timeout: 15_000 });
    await expect(page.locator(".hr-result")).toContainText("USDG");
    await expect(page.locator(".proof-steps li")).toHaveCount(3);
    await expect(page.locator(".hero4 .gradient-ascii-canvas")).toBeVisible();
    await expect(page.getByRole("link", { name: "AFTERBELL on X" }).first()).toHaveAttribute("href", /x\.com\//);
    await page.getByRole("link", { name: "Watch a recorded week" }).click();
    await expect(page).toHaveURL(/#replay$/);
    await page.getByRole("button", { name: /Run the agents/ }).click();
    await expect(page).toHaveURL(/\/app\/analyze\?address=0x9b85/);
    await expect(page.getByRole("heading", { name: "Log in to AFTERBELL" })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("reduced motion shows the finished run without animating", async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: "reduce" });
    const page = await ctx.newPage();
    await page.goto("/");
    await expect(page.locator(".hr-step.done")).toHaveCount(6);
    await expect(page.locator(".hr-result.on")).toBeVisible();
    await ctx.close();
  });

  test("real data sections: live execution, Hermes, markets, replay", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: /Live execution/ })).toBeVisible();
    await expect(page.locator(".gantt-row")).toHaveCount(6);
    await expect(page.getByText("afterbell_run_specialist").first()).toBeVisible();
    await expect(page.locator("#markets table tbody tr").first()).toContainText("/");
    await expect(page.getByText(/Recorded mainnet replay, captured/).first()).toBeVisible();
  });

  test("replay: keyboard scrubber, size change, evidence links", async ({ page }) => {
    await page.goto("/replay");
    await expect(page.locator(".chart")).toHaveCount(3);
    const lead = page.locator(".figure.lead .value");
    const before = await lead.textContent();
    const slider = page.getByRole("slider", { name: "Time" });
    await slider.focus();
    await page.keyboard.press("Home");
    expect(await lead.textContent()).not.toBe(before);
    await page.keyboard.press("End");
    await expect(lead).toHaveText(before!);
    await page.getByRole("button", { name: "50,000" }).click();
    await expect(page.getByText("Estimated exit for 50,000 RIPE")).toBeVisible();
    await expect(page.locator(".evlist a").first()).toHaveAttribute("href", /robinhoodchain\.blockscout\.com\/tx\/0x[0-9a-f]{64}/);
  });

  test("agents and markets pages show live data", async ({ page }) => {
    await page.goto("/agents");
    await expect(page.getByRole("heading", { name: /Hermes runs the agents/ })).toBeVisible();
    await expect(page.getByText(/specialist$/).first()).toBeVisible();
    await page.goto("/markets");
    await expect(page.locator("table tbody tr")).not.toHaveCount(0);
  });
});

test.describe("app (logged in)", () => {
  test("login gate, dashboard, validation and unsupported state", async ({ page }) => {
    await loginWithWallet(page, ANALYST);
    await expect(page.getByRole("heading", { name: "What can you get out today?" })).toBeVisible();
    await page.goto("/app/analyze");
    await page.getByRole("button", { name: "Estimate my exit" }).click();
    await expect(page.getByText(/Paste a 0x address/)).toBeVisible();
    await page.getByLabel("Token or pool address").fill("0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168");
    await page.getByLabel("Position size").fill("100");
    await page.getByRole("button", { name: "Estimate my exit" }).click();
    await page.waitForURL(/\/app\/runs\/run_/);
    await expect(page.locator(".notice.warn")).toContainText("That is USDG, the asset AFTERBELL exits into", { timeout: 60_000 });
  });

  test("live run: six agents populate, exit is prominent and simulation-verified", async ({ page }) => {
    await loginWithWallet(page, ANALYST);
    await page.goto("/app/analyze");
    await page.getByRole("button", { name: "Use the RIPE/NVDA pool from the replay" }).click();
    await page.getByRole("button", { name: "Estimate my exit" }).click();
    await page.waitForURL(/\/app\/runs\/run_/);
    await expect(page.locator(".agent")).toHaveCount(6);
    await expect(page.locator(".figure.lead .value")).toContainText("USDG", { timeout: 150_000 });
    await expect(page.locator(".figure.lead .tag.ok")).toHaveText("Simulation-verified");
    await expect(page.locator(".agent .status-dot.succeeded")).toHaveCount(6, { timeout: 60_000 });
    await expect(page.getByRole("heading", { name: "Brief" })).toBeVisible();
    await page.locator(".agent summary").filter({ has: page.locator(".aname", { hasText: /^Exit$/ }) }).click();
    await expect(page.locator(".agent[open] .cite").first()).toHaveText(/^ev_[0-9a-f]{12}$/);
    await page.goto("/app/runs");
    await expect(page.locator("table tbody tr").first()).toContainText("RIPE/NVDA");
  });

  test("unknown run shows a clear message", async ({ page }) => {
    await loginWithWallet(page, ANALYST);
    await page.goto("/app/runs/run_doesnotexist");
    await expect(page.locator(".notice.bad[role=alert]")).toContainText("Run not found");
  });

  test("watch: review, pay with BELL, active watch, pause/resume", async ({ page }) => {
    const { addr, cfg } = await loginWithWallet(page, PAYER);
    test.skip(!cfg.configured, "payments not configured");
    await page.goto("/app/watch");
    await expect(page.getByText(/Payment network:/)).toContainText(String(cfg.chainId));
    await expect(page.getByText(/Linked to your account/)).toBeVisible();
    const bal = await createPublicClient({ transport: http(cfg.walletRpcUrl) }).readContract({ address: cfg.token, abi: parseAbi(["function balanceOf(address) view returns (uint256)"]), functionName: "balanceOf", args: [addr] });
    if (bal < BigInt(cfg.priceBase)) {
      await page.getByRole("button", { name: "Get test BELL" }).click();
      await expect(page.getByText("Received 100 test BELL.")).toBeVisible({ timeout: 60_000 });
    }
    await page.getByLabel("Alert below (USDG)").fill("800");
    await page.getByRole("button", { name: "Review watch" }).click();
    await expect(page.getByRole("heading", { name: "Review before paying" })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/No approval on RIPE/)).toBeVisible();
    await page.getByRole("button", { name: /Pay 25 BELL and start watch/ }).click();
    await expect(page.locator(".notice.bad").or(page.getByText(/Your seven-day watch is active/))).toBeVisible({ timeout: 150_000 });
    await expect(page.getByText(/Your seven-day watch is active/)).toBeVisible({ timeout: 5_000 });
    const row = () => page.locator("table tr", { hasText: "800 USDG" }).first();
    await expect(row()).toContainText("watching");
    await row().getByRole("button", { name: "Pause" }).click();
    await expect(row()).toContainText("paused");
    await row().getByRole("button", { name: "Resume" }).click();
    await expect(row()).toContainText("watching");
  });
});

test("methodology shows integration status", async ({ page }) => {
  await page.goto("/methodology");
  await expect(page.getByText(/Analysis RPC \(mainnet 4663\)/)).toBeVisible();
  await expect(page.getByText(/Hermes Agent/).first()).toBeVisible();
});
