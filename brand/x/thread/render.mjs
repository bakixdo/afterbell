// node brand/x/thread/render.mjs  -> post-1.png, post-end.png (1600x900, rendered at 2x then saved at 1600x900)
import { chromium } from "@playwright/test";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
const dir = path.dirname(fileURLToPath(import.meta.url));
const b = await chromium.launch({ channel: "chrome" });
for (const n of ["post-1", "post-end"]) {
  const p = await b.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
  await p.goto(pathToFileURL(path.join(dir, `${n}.html`)).href, { waitUntil: "networkidle" });
  await p.evaluate(() => document.fonts.ready);
  await p.locator("#cap").screenshot({ path: path.join(dir, `${n}.png`) });
  await p.close(); console.log("wrote", n + ".png");
}
await b.close();
