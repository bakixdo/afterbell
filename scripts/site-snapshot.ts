/**
 * Save the engine's current public state to data/site-snapshot.json. The public site (Vercel) shows it,
 * labelled as a snapshot, whenever the engine is unreachable. Run on the engine and commit the file:
 *   npm run site:snapshot
 */
import "./load-env";
import { writeFileSync } from "node:fs";
import { computePublicState } from "@/server/publicState";

const s = await computePublicState();
writeFileSync("data/site-snapshot.json", JSON.stringify({ ...s, source: "snapshot", engineOnline: false }, null, 1));
console.log(`wrote data/site-snapshot.json · run ${s.latestRun?.run.id ?? "none"} · ${s.runsTotal} runs · generated ${s.generatedAt}`);
process.exit(0);
