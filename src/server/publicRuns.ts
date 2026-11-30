import { db } from "./db";
import type { RunRow, TaskRow } from "./runs";
import type { Report } from "@/lib/report/assemble";
import type { VerifyFacts } from "@/components/VerifyPanel";
import { MAINNET } from "@/lib/config/networks";
import { formatUnitsFixed } from "@/lib/math/units";

export function latestPublicRun(): { run: RunRow; tasks: TaskRow[]; report: Report } | null {
  try {
    const run = db().prepare("SELECT * FROM runs WHERE is_public=1 AND status='succeeded' AND kind='live' ORDER BY finished_at DESC LIMIT 1").get() as RunRow | undefined;
    if (!run?.report_json) return null;
    const tasks = db().prepare("SELECT * FROM tasks WHERE run_id=? ORDER BY rowid").all(run.id) as TaskRow[];
    return { run, tasks, report: JSON.parse(run.report_json) };
  } catch {
    return null;
  }
}

export function runVerifyFacts(run: Pick<RunRow, "id" | "mode">, tasks: Pick<TaskRow, "specialist" | "started_at" | "finished_at" | "executor">[], report: Report): VerifyFacts {
  const m = report.market;
  const ex = report.exit;
  const contracts = m
    ? [
        { label: "Pool (Uniswap V2)", address: m.pair },
        { label: m.traded.symbol, address: m.traded.address },
        { label: `${m.stock.symbol} Stock Token`, address: m.stock.address },
        { label: "USDG", address: m.quote.address },
        ...(ex?.best?.legs.filter((l) => l.venue === "uniswap-v3").map((l) => ({ label: `Exit pool (V3 ${l.feePips / 10_000}%)`, address: l.pool })) ?? []),
        { label: "Uniswap V3 QuoterV2", address: MAINNET.uniswap.v3QuoterV2 },
      ]
    : [];
  const txs = (report.flow?.largest ?? []).slice(0, 3).map((e) => ({ label: `Largest ${e.kind}`, hash: e.tx }));
  return {
    title: run.mode === "hermes" ? "Hermes run" : "Deterministic run",
    network: { name: report.network.name, chainId: report.network.chainId },
    mode: run.mode === "hermes" ? "Hermes Agent, one process per specialist" : "AFTERBELL deterministic specialists (Hermes not configured)",
    pinnedBlock: report.pinned.block, pinnedTimestamp: report.pinned.timestamp,
    sources: [
      { label: "Robinhood Chain RPC", url: "https://docs.robinhood.com/chain/connecting/" },
      { label: "RHJ Stock Token registry", url: "https://api.robinhood.com/rhj/assets" },
      { label: "Uniswap deployments", url: "https://developers.uniswap.org/deployments.json" },
      { label: "Chainlink Robinhood feeds", url: "https://docs.chain.link/data-feeds/tokenized-equity-feeds/robinhood" },
    ],
    contracts, txs,
    inputs: m
      ? [
          { label: "Position size", value: `${formatUnitsFixed(BigInt(m.sizeBase), m.traded.decimals, 2)} ${m.traded.symbol} (${m.sizeBase} base units)` },
          { label: "Pool reserves", value: `${m.reserveTraded} / ${m.reserveStock}` },
          { label: "Exit status", value: report.headline.exitStatus },
          { label: "Run id", value: run.id },
        ]
      : [{ label: "Run id", value: run.id }],
    executions: tasks.map((t) => ({ specialist: t.specialist, startedAt: t.started_at, finishedAt: t.finished_at, executor: t.executor })),
    reproduce: `npm run analyze -- ${m?.pair ?? "<address>"} ${m ? formatUnitsFixed(BigInt(m.sizeBase), m.traded.decimals, 2).replace(/,/g, "") : "<size>"}\n# pins latest block; compare with block ${report.pinned.block}`,
  };
}
