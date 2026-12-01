// node brand/x/demo2/build.mjs -> brand/x/demo2/index.html (template + real run data from el/meta.json)
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const dir = path.dirname(fileURLToPath(import.meta.url));
const m = JSON.parse(readFileSync(path.join(dir, "el/meta.json"), "utf8"));
const net = Number((m.lead.match(/([\d,]+\.\d+)\s*USDG/) || [])[1]?.replace(/,/g, "") || 0);
const meta = { runId: m.runId, runSeconds: m.runSeconds, block: m.block, net, cards: m.cards, checks: m.checks, rects: m.rects };
const html = readFileSync(path.join(dir, "template.html"), "utf8").replace("__META__", JSON.stringify(meta)).replace("__CHECKS__", String(m.checks.length));
writeFileSync(path.join(dir, "index.html"), html);
console.log(`built · run ${m.runId} · ${m.runSeconds}s · block ${m.block} · exit ${net} USDG · ${m.checks.length} checks`);
