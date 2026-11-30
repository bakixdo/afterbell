// node brand/x/series/render.mjs -> 1..4 PNGs at 3200x1800
import { chromium } from "@playwright/test";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
const dir = path.dirname(fileURLToPath(import.meta.url));
const b = await chromium.launch({ channel: "chrome" });
for (const n of ["1-shipped", "2-verifier", "3-replay", "4-roadmap"]) {
  const p = await b.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2 });
  await p.goto(pathToFileURL(path.join(dir, `${n}.html`)).href, { waitUntil: "networkidle" });
  await p.evaluate(() => document.fonts.ready);
  const over = await p.evaluate(() => [...document.querySelectorAll("#cap *")].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > 1601 || r.bottom > 901); }).length);
  await p.locator("#cap").screenshot({ path: path.join(dir, `${n}.png`) });
  console.log(n, "elements outside frame:", over);
  await p.close();
}
await b.close();
