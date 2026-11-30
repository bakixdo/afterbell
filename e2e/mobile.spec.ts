import { expect, test } from "@playwright/test";

test("mobile: no horizontal scroll and exit estimate precedes agent panels", async ({ page }) => {
  for (const path of ["/", "/agents", "/markets", "/app", "/replay", "/replay/ripe-nvda-2026-11-15", "/methodology"]) {
    await page.goto(path);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
  // the replay's exit figure is above the charts on mobile
  await page.goto("/replay");
  const fig = await page.locator(".figure.lead").boundingBox();
  const charts = await page.locator(".charts").first().boundingBox();
  expect(fig!.y).toBeLessThan(charts!.y);
});
