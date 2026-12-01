// Capture the real AFTERBELL product for the demo video: homepage → analyze → live six-agent run → report → watch → replay.
// node brand/x/demo/capture.mjs   (writes brand/x/demo/shots/*.png at 3200x1800, plus shots/run.json)
// Uses a temporary demo session on the engine's database, removed at the end.
import { chromium } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(dir, "shots");
mkdirSync(out, { recursive: true });
const DB = process.env.AFTERBELL_DB_PATH || "var/dev.db";
const SITE = "https://afterbellagents.xyz", APP = "https://app.afterbellagents.xyz";
const TOKEN_ADDR = "0x9b8537be0fd5cf9b2ad495c5a85130d5bae4769d", SIZE = "10000";

// temporary demo session
const token = randomBytes(32).toString("base64url");
const idHash = createHash("sha256").update(token).digest("hex");
const now = Math.floor(Date.now() / 1000);
const sql = (q) => execFileSync("sqlite3", [DB, q], { encoding: "utf8" });
sql(`INSERT INTO sessions(id_hash,address,subject,wallets_json,auth_method,profile_json,created_at,expires_at) VALUES ('${idHash}','demo:afterbell','demo:afterbell','[]','privy','{"email":"demo@afterbellagents.xyz"}',${now},${now + 3600})`);

const b = await chromium.launch({ channel: "chrome", args: ["--host-resolver-rules=MAP app.afterbellagents.xyz 104.21.68.26, MAP afterbellagents.xyz 216.198.79.1, MAP www.afterbellagents.xyz 216.198.79.1"] });
const ctx = await b.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2 });
await ctx.addCookies([{ name: "ab_session", value: token, domain: "app.afterbellagents.xyz", path: "/", httpOnly: true, secure: true, sameSite: "Lax" }]);
const p = await ctx.newPage();
let n = 0;
const shot = async (name, opts = {}) => { const f = `${String(++n).padStart(2, "0")}-${name}.png`; await p.screenshot({ path: path.join(out, f), ...opts }); console.log("shot", f); return f; };
const meta = { shots: [] };

try {
  // 1. homepage, then type the token like a visitor
  await p.goto(SITE + "/", { waitUntil: "networkidle", timeout: 90000 });
  await p.waitForTimeout(1500);
  meta.shots.push(await shot("home"));
  await p.fill("#h-addr", TOKEN_ADDR);
  await p.fill("#h-size", SIZE);
  meta.shots.push(await shot("home-typed"));

  // 2. submit → app (analyze page, prefilled from the query)
  await Promise.all([p.waitForURL(/app\.afterbellagents\.xyz\/app\/analyze/, { timeout: 60000 }), p.click(".h2-form button[type=submit]")]);
  await p.waitForLoadState("networkidle"); await p.waitForTimeout(1200);
  meta.shots.push(await shot("analyze"));

  // 3. start the run, capture the live agents
  const size = p.locator("#size"); if (await size.count()) await size.fill(SIZE);
  await Promise.all([p.waitForURL(/\/app\/runs\//, { timeout: 60000 }), p.locator("form button[type=submit]").first().click()]);
  const runId = p.url().split("/app/runs/")[1].split(/[?#]/)[0];
  meta.runId = runId; console.log("run", runId);
  const t0 = Date.now(); let status = "";
  for (let i = 0; i < 80; i++) {
    await p.waitForTimeout(4000);
    meta.shots.push(await shot(`run-${String(i).padStart(2, "0")}`));
    status = JSON.parse(sql(`SELECT json_object('s',status) FROM runs WHERE id='${runId}'`) || '{"s":""}').s;
    if (["succeeded", "failed", "cancelled"].includes(status)) break;
  }
  meta.status = status; meta.runSeconds = Math.round((Date.now() - t0) / 1000);
  await p.waitForTimeout(3000);
  await p.evaluate(() => window.scrollTo(0, 0));
  meta.shots.push(await shot("report-top"));
  meta.shots.push(await shot("report-full", { fullPage: true }));

  // 4. watch page (shown, not paid)
  await p.goto(APP + "/app/watch", { waitUntil: "networkidle", timeout: 60000 }); await p.waitForTimeout(1500);
  meta.shots.push(await shot("watch"));

  // 5. replay on the public site
  await p.goto(SITE + "/replay", { waitUntil: "networkidle", timeout: 90000 }); await p.waitForTimeout(2000);
  meta.shots.push(await shot("replay"));
} finally {
  sql(`DELETE FROM sessions WHERE id_hash='${idHash}'`);
  writeFileSync(path.join(out, "run.json"), JSON.stringify(meta, null, 1));
  await b.close();
  console.log("done; demo session removed", JSON.stringify({ runId: meta.runId, status: meta.status, runSeconds: meta.runSeconds }));
}
