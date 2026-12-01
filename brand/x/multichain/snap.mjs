// Visual check: freeze the timeline at key seconds and screenshot (adapted from bang-motion snap.mjs, Playwright + system Chrome).
// node brand/x/video/snap.mjs <outDir> <sec> [<sec> ...]
import { chromium } from "@playwright/test";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";
import { mkdir } from "node:fs/promises";
const dir = path.dirname(fileURLToPath(import.meta.url));
const [out, ...times] = process.argv.slice(2);
await mkdir(out, { recursive: true });
const b = await chromium.launch({ channel: "chrome" });
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
p.on("pageerror", (e) => console.log("PAGEERROR", e.message));
await p.goto(pathToFileURL(path.join(dir, "index.html")).href + "?clean=1", { waitUntil: "networkidle" });
await p.waitForFunction("window.OPENER && window.OPENER.ready");
for (const ts of times) {
  const t = Number(ts);
  await p.evaluate(async (time) => { window.OPENER.seek(time); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); window.OPENER.seek(time); }, t);
  await p.screenshot({ path: `${out}/t${t.toFixed(2).replace(".", "_")}.png` });
}
await b.close();
