// Render every frame of index.html by seeking the timeline (no screen recording, no dropped frames).
// node brand/x/video/export.mjs <framesDir> [fps=60]
import { chromium } from "@playwright/test";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";
import { mkdir } from "node:fs/promises";

const dir = path.dirname(fileURLToPath(import.meta.url));
const out = process.argv[2];
const FPS = Number(process.argv[3] || 60);
await mkdir(out, { recursive: true });

const b = await chromium.launch({ channel: "chrome" });
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
p.on("pageerror", (e) => console.log("PAGEERROR", e.message));
await p.goto(pathToFileURL(path.join(dir, "index.html")).href + "?clean=1", { waitUntil: "networkidle" });
await p.waitForFunction("window.OPENER && window.OPENER.ready");
const DURATION = await p.evaluate(() => window.OPENER.DURATION);
const total = Math.round(DURATION * FPS);
for (let i = 0; i < total; i++) {
  await p.evaluate(async (t) => {
    window.OPENER.seek(t);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    window.OPENER.seek(t);
  }, i / FPS);
  await p.screenshot({ path: `${out}/f${String(i).padStart(5, "0")}.png` });
  if (i % FPS === 0) process.stdout.write(`${(i / FPS).toFixed(0)}s `);
}
await b.close();
console.log(`\n${total} frames @ ${FPS}fps -> ${out}`);
