/**
 * TEST DOUBLE — not Hermes. Accepts the same CLI shape AFTERBELL uses for Hermes
 * (`chat --oneshot -Q --query-file - ...`), reads the prompt from stdin, and drives
 * the AFTERBELL MCP server exactly as a specialist agent would. Used only to test
 * the Hermes-mode plumbing (process spawn, task tokens, MCP calls, findings, brief)
 * without an LLM. Runs it produces must never be presented as Hermes runs.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

if (process.argv.includes("--version")) {
  console.log("hermes-stub 0.0.0 (TEST DOUBLE, not Hermes Agent)");
  process.exit(0);
}
const prompt = await new Promise<string>((res) => { let s = ""; process.stdin.on("data", (d) => (s += d)); process.stdin.on("end", () => res(s)); });
const transport = new StdioClientTransport({ command: "npx", args: ["tsx", "mcp/server.ts"], env: process.env as Record<string, string>, stderr: "ignore" });
const client = new Client({ name: "hermes-stub", version: "0.0.0" });
await client.connect(transport);
const call = async (name: string, args: Record<string, unknown>) => JSON.parse(((await client.callTool({ name, arguments: args })).content as { text: string }[])[0].text);
const task = prompt.match(/abt_[A-Za-z0-9_-]{20,64}/)?.[0];
const brief = prompt.match(/abb_[A-Za-z0-9_-]{20,64}/)?.[0];
if (task) {
  await call("afterbell_begin_task", { task_token: task });
  const r = await call("afterbell_run_specialist", { task_token: task });
  const notes = (r.claims ?? []).slice(0, 6).map((c: { text: string; kind: string; evidenceIds: string[] }) => ({ text: c.text, kind: c.kind, evidenceIds: c.evidenceIds }));
  const out = await call("afterbell_submit_findings", { task_token: task, summary: `[test double] ${r.status}${r.reason ? ": " + r.reason : ""}`, notes });
  console.log(JSON.stringify(out));
} else if (brief) {
  const claims = JSON.parse(prompt.split("Verified claims:\n```json\n")[1].split("\n```")[0]) as { id: string; kind: string; text: string }[];
  const facts = claims.filter((c) => c.kind === "fact").slice(0, 4);
  const out = await call("afterbell_submit_brief", { task_token: brief, sections: [{ heading: "Test double brief", sentences: facts.map((c) => ({ text: c.text, kind: "fact", claimIds: [c.id] })) }] });
  console.log(JSON.stringify(out));
}
await client.close();
console.log("DONE");
