/**
 * Hermes Agent integration (Nous Research). Invocation path, per the Hermes CLI
 * reference: one non-interactive process per specialist —
 *   hermes chat --oneshot -Q --query-file - --toolsets mcp-afterbell --max-turns N
 * under an isolated Hermes profile (`hermes -p afterbell`, ~/.hermes/profiles/afterbell)
 * whose config.yaml registers the AFTERBELL MCP server (stdio). Each process therefore is a separately
 * observable execution (PID, timestamps, MCP tool calls tagged with its task token).
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { getRun } from "./runs";

export interface HermesStatus {
  available: boolean;
  binary: string | null;
  version: string | null;
  home: string;
  configPresent: boolean;
  mcpConfigured: boolean;
  providerKeyPresent: boolean;
  provider: string | null;
  model: string | null;
  reasons: string[];
  checkedAt: string;
}

const PROVIDER_KEYS = ["OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "NOUS_API_KEY", "GEMINI_API_KEY", "DEEPSEEK_API_KEY", "XAI_API_KEY"];

/** AFTERBELL runs Hermes under an isolated Hermes profile (`hermes -p afterbell`). */
export const hermesProfile = () => process.env.HERMES_PROFILE || "afterbell";
export const hermesHome = () => resolve(/*turbopackIgnore: true*/ process.env.HERMES_PROFILE_DIR || join(process.env.HOME || "", ".hermes/profiles", hermesProfile()));

function findBinary(): string | null {
  if (process.env.HERMES_BIN) return existsSync(process.env.HERMES_BIN) ? process.env.HERMES_BIN : null;
  const r = spawnSync("sh", ["-c", "command -v hermes"], { encoding: "utf8" });
  const p = r.stdout?.trim();
  if (p) return p;
  const local = join(process.env.HOME || "", ".local/bin/hermes");
  return existsSync(local) ? local : null;
}

let cached: { at: number; s: HermesStatus } | null = null;

export function hermesStatus(force = false): HermesStatus {
  if (!force && cached && Date.now() - cached.at < 30_000) return cached.s;
  const reasons: string[] = [];
  const home = hermesHome();
  const binary = findBinary();
  let version: string | null = null;
  if (!binary) reasons.push("Hermes CLI not found (set HERMES_BIN or install from https://hermes-agent.nousresearch.com/docs/getting-started/installation).");
  else {
    const v = spawnSync(binary, ["-p", hermesProfile(), "--version"], { encoding: "utf8", timeout: 20_000, env: { PATH: process.env.PATH || "", HOME: process.env.HOME || "" } as unknown as NodeJS.ProcessEnv });
    version = (v.stdout || v.stderr || "").trim().split("\n")[0]?.slice(0, 80) || null;
    if (v.status !== 0) reasons.push("`hermes --version` failed.");
  }
  const cfgPath = join(home, "config.yaml");
  const configPresent = existsSync(cfgPath);
  const cfg = configPresent ? readFileSync(cfgPath, "utf8") : "";
  const mcpConfigured = /mcp_servers:\s*[\s\S]*?\n\s+afterbell:/m.test(cfg);
  if (!configPresent) reasons.push(`Hermes profile "${hermesProfile()}" not found (run: hermes profile create ${hermesProfile()} && npm run hermes:check -- --init).`);
  else if (!mcpConfigured) reasons.push("Hermes profile config does not register the `afterbell` MCP server.");
  const envFile = join(home, ".env");
  const envText = existsSync(envFile) ? readFileSync(envFile, "utf8") : "";
  const providerKeyPresent = PROVIDER_KEYS.some((k) => !!process.env[k] || new RegExp(`^${k}=.+`, "m").test(envText)) || /provider:\s*(nous|openai-codex|xai-oauth|qwen-oauth|minimax-oauth)/.test(cfg);
  if (!providerKeyPresent) reasons.push(`No LLM provider credential found (one of ${PROVIDER_KEYS.join(", ")} in the environment or ${envFile}).`);
  if (process.env.HERMES_ENABLED === "0") reasons.push("HERMES_ENABLED=0.");
  const s: HermesStatus = {
    available: reasons.length === 0, binary, version, home, configPresent, mcpConfigured, providerKeyPresent,
    provider: process.env.HERMES_PROVIDER || null, model: process.env.HERMES_MODEL || null, reasons, checkedAt: new Date().toISOString(),
  };
  cached = { at: Date.now(), s };
  return s;
}

export interface HermesProcessResult {
  pid: number | null;
  exitCode: number | null;
  signal: string | null;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  timedOut: boolean;
  cancelled: boolean;
  stdoutTail: string;
  stderrTail: string;
  argv: string[];
}

export async function runHermesProcess(opts: { runId: string; prompt: string; timeoutMs: number; maxTurns?: number }): Promise<HermesProcessResult> {
  const st = hermesStatus();
  if (!st.available || !st.binary) throw new Error("Hermes not available: " + st.reasons.join(" "));
  const argv = ["-p", hermesProfile(), "chat", "--oneshot", "-Q", "--ignore-rules", "--query-file", "-", "--toolsets", "mcp-afterbell", "--max-turns", String(opts.maxTurns ?? 10)];
  if (st.provider) argv.push("--provider", st.provider);
  if (st.model) argv.push("--model", st.model);
  // Minimal environment: no wallet keys, no payment config, nothing the agent doesn't need.
  const env: Record<string, string> = {
    PATH: process.env.PATH || "", HOME: process.env.HOME || "",
    AFTERBELL_DB_PATH: resolve(/*turbopackIgnore: true*/ process.env.AFTERBELL_DB_PATH || "var/afterbell.db"),
  };
  for (const k of PROVIDER_KEYS) if (process.env[k]) env[k] = process.env[k]!;
  for (const k of ["ANALYSIS_RPC_URL", "RPC_CONCURRENCY", "AFTERBELL_OFFLINE"]) if (process.env[k]) env[k] = process.env[k]!;
  const startedAt = new Date();
  return await new Promise<HermesProcessResult>((resolveP) => {
    const child = spawn(st.binary!, argv, { env: env as unknown as NodeJS.ProcessEnv, cwd: process.cwd(), stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "", timedOut = false, cancelled = false;
    child.stdout.on("data", (d) => (out = (out + d).slice(-8000)));
    child.stderr.on("data", (d) => (err = (err + d).slice(-8000)));
    child.stdin.end(opts.prompt);
    const killTimer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 5000);
    }, opts.timeoutMs);
    const cancelPoll = setInterval(() => {
      if (getRun(opts.runId)?.cancel_requested) {
        cancelled = true;
        child.kill("SIGTERM");
      }
    }, 1000);
    child.on("close", (code, signal) => {
      clearTimeout(killTimer);
      clearInterval(cancelPoll);
      const finishedAt = new Date();
      resolveP({ pid: child.pid ?? null, exitCode: code, signal: signal ?? null, startedAt: startedAt.toISOString(), finishedAt: finishedAt.toISOString(), durationMs: finishedAt.getTime() - startedAt.getTime(), timedOut, cancelled, stdoutTail: out.slice(-2000), stderrTail: err.slice(-2000), argv });
    });
    child.on("error", (e) => {
      clearTimeout(killTimer);
      clearInterval(cancelPoll);
      const finishedAt = new Date();
      resolveP({ pid: null, exitCode: null, signal: null, startedAt: startedAt.toISOString(), finishedAt: finishedAt.toISOString(), durationMs: finishedAt.getTime() - startedAt.getTime(), timedOut, cancelled, stdoutTail: "", stderrTail: String(e.message), argv });
    });
  });
}

const PROMPT_DIR = () => join(process.cwd(), "hermes/prompts");

export function specialistPrompt(p: { specialist: string; title: string; deliverable: string; token: string; runId: string; upstream: unknown }): string {
  const tpl = readFileSync(join(PROMPT_DIR(), "specialist.md"), "utf8");
  return tpl
    .replaceAll("{{SPECIALIST}}", p.specialist)
    .replaceAll("{{TITLE}}", p.title)
    .replaceAll("{{DELIVERABLE}}", p.deliverable)
    .replaceAll("{{TASK_TOKEN}}", p.token)
    .replaceAll("{{RUN_ID}}", p.runId)
    .replaceAll("{{UPSTREAM_JSON}}", JSON.stringify(p.upstream).slice(0, 12_000));
}

export function briefPrompt(p: { token: string; runId: string; claims: unknown; headline: unknown; gaps: unknown }): string {
  const tpl = readFileSync(join(PROMPT_DIR(), "brief.md"), "utf8");
  return tpl
    .replaceAll("{{TASK_TOKEN}}", p.token)
    .replaceAll("{{RUN_ID}}", p.runId)
    .replaceAll("{{CLAIMS_JSON}}", JSON.stringify(p.claims).slice(0, 16_000))
    .replaceAll("{{HEADLINE_JSON}}", JSON.stringify(p.headline))
    .replaceAll("{{GAPS_JSON}}", JSON.stringify(p.gaps).slice(0, 4000));
}
