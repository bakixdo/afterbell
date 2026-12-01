// Capture real AFTERBELL UI as separate elements for the 1-minute demo: homepage, analyze, each agent card per
// status change during a live six-agent run, result card, verifier checks, routes, brief, watch form, replay chart.
// node brand/x/demo2/capture.mjs   -> brand/x/demo2/el/*.png (2x) + el/meta.json
// Uses a temporary demo session on the engine database, removed at the end.
import { chromium } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(dir, "el");
mkdirSync(out, { recursive: true });
const DB = "var/dev.db";
const SITE = "https://afterbellagents.xyz", APP = "https://app.afterbellagents.xyz";
const ADDR = "0x9b8537be0fd5cf9b2ad495c5a85130d5bae4769d", SIZE = "10000";
const sql = (q) => execFileSync("sqlite3", [DB, q], { encoding: "utf8" });
const token = randomBytes(32).toString("base64url"), idHash = createHash("sha256").update(token).digest("hex"), now = Math.floor(Date.now() / 1000);
sql(`INSERT INTO sessions(id_hash,address,subject,wallets_json,auth_method,profile_json,created_at,expires_at) VALUES ('${idHash}','demo:afterbell','demo:afterbell','[]','privy','{"email":"demo@afterbellagents.xyz"}',${now},${now + 3600})`);

const meta = { cards: {}, rects: {} };
const b = await chromium.launch({ channel: "chrome" });
const ctx = await b.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2 });
await ctx.addCookies([{ name: "ab_session", value: token, domain: "app.afterbellagents.xyz", path: "/", httpOnly: true, secure: true, sameSite: "Lax" }]);
const p = await ctx.newPage();
const el = async (sel, name, opts = {}) => {
  const loc = p.locator(sel).first();
  await loc.scrollIntoViewIfNeeded();
  const f = `${name}.png`;
  await loc.screenshot({ path: path.join(out, f), ...opts });
  const box = await loc.boundingBox();
  meta.rects[name] = box && { w: Math.round(box.width), h: Math.round(box.height) };
  console.log("el", f);
  return f;
};
const rect = async (sel) => { const r = await p.locator(sel).first().boundingBox(); return r && { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };

try {
  // homepage (viewport) + hero form positions
  await p.goto(SITE + "/", { waitUntil: "networkidle", timeout: 90000 }); await p.waitForTimeout(1500);
  await p.screenshot({ path: path.join(out, "home.png") });
  meta.rects.heroAddr = await rect("#h-addr"); meta.rects.heroBtn = await rect(".h2-form button[type=submit]");
  await p.fill("#h-addr", ADDR); await p.fill("#h-size", SIZE);
  await p.screenshot({ path: path.join(out, "home-typed.png") });
  await Promise.all([p.waitForURL(/app\.afterbellagents\.xyz\/app\/analyze/, { timeout: 60000 }), p.click(".h2-form button[type=submit]")]);
  await p.waitForLoadState("networkidle"); await p.waitForTimeout(1000);
  await p.screenshot({ path: path.join(out, "analyze.png") });
  meta.rects.analyzeBtn = await rect("form button[type=submit]");

  // live run: capture each agent card whenever its status text changes
  await Promise.all([p.waitForURL(/\/app\/runs\//, { timeout: 60000 }), p.locator("form button[type=submit]").first().click()]);
  meta.runId = p.url().split("/app/runs/")[1].split(/[?#]/)[0];
  const t0 = Date.now(); const seen = {};
  for (let i = 0; i < 150; i++) {
    await p.waitForTimeout(2000);
    const cards = p.locator(".agents details.agent");
    const n = await cards.count();
    for (let k = 0; k < n; k++) {
      const c = cards.nth(k);
      const name = (await c.locator(".aname").innerText()).trim().toLowerCase();
      const status = (await c.locator("summary .dim, .dim").first().innerText()).trim().split(",")[0];
      if (seen[name] !== status) {
        seen[name] = status;
        const f = `card-${name}-${status}.png`;
        await c.screenshot({ path: path.join(out, f) });
        (meta.cards[name] ??= []).push({ status, file: f, t: Math.round((Date.now() - t0) / 1000) });
        console.log("card", f);
      }
    }
    const st = sql(`SELECT status FROM runs WHERE id='${meta.runId}'`).trim();
    if (["succeeded", "failed", "cancelled"].includes(st)) { meta.status = st; break; }
  }
  meta.runSeconds = Math.round((Date.now() - t0) / 1000);
  meta.block = (await p.locator("dl.kv a.addr").nth(1).innerText().catch(() => "")).trim();

  // the finished report: wait until the headline shows a valid (or live) quote
  await p.waitForFunction(() => /Quote valid|Live quote/.test(document.querySelector(".figure.lead")?.textContent || ""), null, { timeout: 90000 }).catch(() => {});
  await p.waitForTimeout(800);
  meta.lead = (await p.locator(".figure.lead").innerText()).slice(0, 400);
  await el(".figure.lead", "result-card");
  await el(".figure-row", "result-row");
  await el("section[aria-labelledby='agents-h2']", "agents-panel");
  await el("section[aria-labelledby='routes-h']", "routes");
  await el("section[aria-labelledby='ver-h']", "verifier");
  await el("section.brief", "brief");
  meta.checks = await p.locator("section[aria-labelledby='ver-h'] tbody tr").evaluateAll((rows) => rows.map((r) => r.innerText.split("\t").slice(0, 2).join(" · ")));

  // watch (form filled, nothing paid)
  await p.goto(APP + "/app/watch", { waitUntil: "networkidle", timeout: 60000 }); await p.waitForTimeout(1200);
  const inputs = p.locator("form[aria-labelledby='new-watch-h'] input");
  if (await inputs.count() >= 3) { await inputs.nth(0).fill(ADDR); await inputs.nth(1).fill(SIZE); await inputs.nth(2).fill("1800"); }
  await el("form[aria-labelledby='new-watch-h']", "watch-form");

  // replay chart
  await p.goto(SITE + "/replay", { waitUntil: "networkidle", timeout: 90000 }); await p.waitForTimeout(2000);
  await el(".charts", "replay-charts");
  await p.evaluate(() => window.scrollTo(0, 0)); await p.screenshot({ path: path.join(out, "replay-top.png") });
} finally {
  sql(`DELETE FROM sessions WHERE id_hash='${idHash}'`);
  writeFileSync(path.join(out, "meta.json"), JSON.stringify(meta, null, 1));
  await b.close();
  console.log("done; demo session removed", JSON.stringify({ runId: meta.runId, status: meta.status, runSeconds: meta.runSeconds }));
}
