// Render the X profile picture and banner to PNG.
// Run from the repo root: node brand/x/render.mjs
import { chromium } from "@playwright/test";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const dir = path.dirname(fileURLToPath(import.meta.url));
const jobs = [
  { src: "pfp.html", out: "afterbell-pfp.png", w: 1000, h: 1000, scale: 1 },
  { src: "pfp.html", out: "afterbell-pfp-400.png", w: 1000, h: 1000, scale: 0.4 },
  { src: "banner.html", out: "afterbell-banner.png", w: 1500, h: 500, scale: 2 },
  { src: "banner.html", out: "afterbell-banner-1500.png", w: 1500, h: 500, scale: 1 },
];

const browser = await chromium.launch({ channel: "chrome" });
for (const j of jobs) {
  const page = await browser.newPage({ viewport: { width: j.w, height: j.h }, deviceScaleFactor: j.scale });
  await page.goto(pathToFileURL(path.join(dir, j.src)).href, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await page.locator("#cap").screenshot({ path: path.join(dir, j.out) });
  await page.close();
  console.log("wrote", j.out);
}
await browser.close();
