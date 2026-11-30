/**
 * Hermes integration setup + diagnostics.
 *   npm run hermes:check                 # status
 *   npm run hermes:check -- --init       # create the isolated Hermes profile ($HERMES_HOME)
 *   npm run hermes:check -- --smoke      # start the AFTERBELL MCP server over stdio and call its tools
 */
import "./load-env";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { hermesHome, hermesStatus } from "@/server/hermes";

const home = hermesHome();
if (process.argv.includes("--init")) {
  // Hermes must already have the profile: `hermes profile create afterbell`
  const cfgPath = join(home, "config.yaml");
  if (!existsSync(cfgPath)) {
    console.log(`Profile config ${cfgPath} not found. Run: hermes profile create ${home.split("/").pop()}`);
  } else {
    const cfg = readFileSync(cfgPath, "utf8");
    if (/\n\s+afterbell:/.test(cfg)) console.log(`afterbell MCP server already registered in ${cfgPath}`);
    else {
      const block = `\n# --- AFTERBELL (added by npm run hermes:check -- --init) ---\nmcp_servers:\n  afterbell:\n    command: "npx"\n    args: ["tsx", "mcp/server.ts"]\n    cwd: "${resolve(".")}"\n    env:\n      AFTERBELL_DB_PATH: "\${AFTERBELL_DB_PATH}"\n      ANALYSIS_RPC_URL: "https://rpc.mainnet.chain.robinhood.com"\n    timeout: 180\n    connect_timeout: 60\n    supports_parallel_tool_calls: false\n`;
      if (/^mcp_servers:/m.test(cfg)) console.log(`${cfgPath} already has mcp_servers; add the afterbell entry from hermes/config.example.yaml by hand.`);
      else {
        writeFileSync(cfgPath, cfg + block);
        console.log(`registered afterbell MCP server in ${cfgPath}`);
      }
    }
  }
  const envPath = join(home, ".env");
  if (!existsSync(envPath)) {
    writeFileSync(envPath, "# Add ONE provider key, e.g.\n# OPENROUTER_API_KEY=\n# ANTHROPIC_API_KEY=\n", { mode: 0o600 });
    console.log(`wrote ${envPath} (add a provider key)`);
  }
}

const s = hermesStatus(true);
console.log(JSON.stringify({ available: s.available, binary: s.binary, version: s.version, home: s.home, configPresent: s.configPresent, mcpConfigured: s.mcpConfigured, providerKeyPresent: s.providerKeyPresent, reasons: s.reasons }, null, 2));

if (process.argv.includes("--smoke")) {
  const transport = new StdioClientTransport({ command: "npx", args: ["tsx", "mcp/server.ts"], env: { ...process.env, AFTERBELL_DB_PATH: process.env.AFTERBELL_DB_PATH || "var/afterbell.db" } as Record<string, string>, stderr: "pipe" });
  const client = new Client({ name: "afterbell-smoke", version: "0.1.0" });
  const t0 = Date.now();
  await client.connect(transport);
  const tools = await client.listTools();
  console.log("MCP tools:", tools.tools.map((t) => t.name).join(", "));
  const r = await client.callTool({ name: "afterbell_resolve_market", arguments: { address: "0x9b8537be0fd5cf9b2ad495c5a85130d5bae4769d", size: "10000" } });
  const body = JSON.parse((r.content as { text: string }[])[0].text);
  console.log("afterbell_resolve_market →", body.status, body.data?.traded?.symbol + "/" + body.data?.stock?.symbol, "block", body.data?.block);
  const bad = await client.callTool({ name: "afterbell_run_specialist", arguments: { task_token: "abt_" + "x".repeat(32) } });
  console.log("afterbell_run_specialist with a forged token →", (bad.content as { text: string }[])[0].text, "isError:", bad.isError);
  await client.close();
  console.log(`smoke ok in ${Date.now() - t0}ms`);
}
