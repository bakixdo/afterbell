// Build brand/x/demo/index.html from template.html and the captures in shots/ (see capture.mjs).
// node brand/x/demo/build.mjs
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const run = JSON.parse(readFileSync(path.join(dir, "shots/run.json"), "utf8"));
const shots = run.shots;
const find = (k) => shots.find((f) => f.includes(`-${k}.png`));
const runFrames = shots.filter((f) => /-run-\d+\.png$/.test(f));
// keep the time-lapse to at most ~32 frames, evenly spread, always including the last
const pick = (arr, max) => (arr.length <= max ? arr : Array.from({ length: max }, (_, i) => arr[Math.round((i * (arr.length - 1)) / (max - 1))]));
const frames = pick(runFrames, 32);

const pngHeight = (f) => readFileSync(path.join(dir, "shots", f)).readUInt32BE(20); // IHDR height
const full = find("report-full");
const plan = {
  runId: run.runId,
  home: find("home"), typed: find("home-typed"), analyze: find("analyze"), run: frames,
  full, fullH: Math.round(pngHeight(full) / 2), watch: find("watch"), replay: find("replay"),
  // hero field and button positions on the homepage at 1600x900 (measured on the live site)
  addr: { x: 489, y: 563, w: 329, h: 44 }, btn: { x: 944, y: 563, w: 167, h: 44 },
};
const used = new Set([plan.home, plan.typed, plan.analyze, ...frames, full, plan.watch, plan.replay]);
const imgs = [...used].map((f) => `<img class="shot" data-f="${f}" src="shots/${f}" alt="">`).join("\n");
const html = readFileSync(path.join(dir, "template.html"), "utf8").replace("__SHOTS__", imgs).replace("__PLAN__", JSON.stringify(plan));
writeFileSync(path.join(dir, "index.html"), html);
console.log(`built index.html · run ${run.runId} (${run.status}, ${run.runSeconds}s) · ${frames.length}/${runFrames.length} time-lapse frames · report ${plan.fullH}px tall`);
