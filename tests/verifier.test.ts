import { describe, expect, it } from "vitest";
import { runVerifier, type VerifierInput } from "@/lib/agents/specialists";
import { makeEvidence } from "@/lib/report/evidence";
import type { PairData, SpecialistResult } from "@/lib/agents/types";
import { publicTask } from "@/server/runView";
import { validateBrief, assembleReport } from "@/lib/report/assemble";

const ev = makeEvidence({ kind: "contract_read", chainId: 4663, block: 100, address: "0x9b85", source: "rpc", summary: "reserves", method: "token0/token1/factory/getReserves", data: {} });
const fac = makeEvidence({ kind: "contract_read", chainId: 4663, block: 100, address: "0xfac", source: "rpc", summary: "factory", method: "getPair(token0,token1)", data: { confirms: true, returned: "0x9b85" } });
const reg = makeEvidence({ kind: "registry", chainId: 4663, address: "0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec", source: "rhj", summary: "match", data: { chainId: 4663, symbol: "NVDA" } });
const pair: PairData = {
  kind: "v2-stock-pair", venue: "Uniswap V2", pair: "0x9b8537be0fd5cf9b2ad495c5a85130d5bae4769d", factory: "0x8bce",
  traded: { address: "0x4d3f37a965b21ab4122e92dd41d2693e742c883b", symbol: "RIPE", name: "Ripe", decimals: 18 },
  stock: { address: "0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec", symbol: "NVDA", name: "NVIDIA", decimals: 18, registryId: "x", registryOrigin: "snapshot" },
  quote: { address: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", symbol: "USDG", name: "Global Dollar", decimals: 6 },
  tradedIsToken0: true, reserveTraded: "83457000000000000000000", reserveStock: "139962000000000000000", pairPriceWad: "1677073", sizeBase: "10000000000000000000000",
  block: 100, blockTimestamp: 1_000_000, resolvedFrom: "pair-address", curatedReplayId: null,
};
pair.pairPriceWad = ((BigInt(pair.reserveStock) * 10n ** 18n) / BigInt(pair.reserveTraded)).toString();

function input(over: Partial<VerifierInput> = {}): VerifierInput {
  const pr: SpecialistResult<PairData> = { status: "ok", data: pair, claims: [{ id: "cl_a", specialist: "pair", kind: "fact", text: "pool", evidenceIds: [ev.id, fac.id] }], evidence: [ev, fac, reg] };
  return { block: 100, blockTimestamp: 1_000_000, reportTime: 1_000_010, pair: pr, stock: null, flow: null, exit: null, replay: null, ...over };
}

describe("verifier", () => {
  it("passes a consistent, fully cited report", () => {
    const v = runVerifier(input());
    expect(v.data.inconsistencies).toEqual([]);
    expect(v.data.checks.find((c) => c.id === "math.pairPrice")?.ok).toBe(true);
  });
  it("flags factual claims without evidence (provenance)", () => {
    const i = input();
    i.pair.claims.push({ id: "cl_orphan", specialist: "pair", kind: "fact", text: "uncited", evidenceIds: ["ev_doesnotexist"] });
    const v = runVerifier(i);
    expect(v.data.inconsistencies.some((x) => /cites existing evidence/.test(x.check))).toBe(true);
  });
  it("flags evidence from after the pinned block or another chain", () => {
    const i = input();
    i.pair.evidence.push(makeEvidence({ kind: "log", chainId: 1, block: 101, source: "x", summary: "future", data: {} }));
    const v = runVerifier(i);
    expect(v.data.inconsistencies.map((x) => x.check).join()).toMatch(/after the pinned block/);
    expect(v.data.inconsistencies.map((x) => x.check).join()).toMatch(/chain 4663/);
  });
  it("discloses stale quotes and stale feeds as gaps", () => {
    const exitData = { sizeBase: pair.sizeBase, block: 100, blockTimestamp: 1_000_000, quotedAt: "", expiresAt: "", ttlSec: 60, routes: [], best: null, status: "quote-only" as const, simulation: null, netUsdg: null, marginalUsdg: null, gas: null, netAfterGasUsdg: null, assumptions: [] };
    const stockData = { symbol: "NVDA", address: pair.stock.address, feeds: [{ name: "Robinhood NVDA / USD", proxy: "0x1", kind: "market-hours" as const, answer: "16140001379", decimals: 8, updatedAt: 900_000, ageSec: 100_000, heartbeatSec: 86_400, fresh: false }], referenceUsdWad: "161400013790000000000", referenceFeed: "Robinhood NVDA / USD", session: { key: "closed", label: "Market closed", note: "" }, registryMultiplier: "1", uiMultiplierOnchain: null, oraclePaused: false, tradingCapabilities: null, rest: null, limitations: [] };
    const v = runVerifier(input({ reportTime: 1_000_500, exit: { status: "ok", data: exitData, claims: [], evidence: [] }, stock: { status: "ok", data: stockData, claims: [], evidence: [] } }));
    expect(v.data.gaps.some((g) => /Quote within 60s/.test(g.check))).toBe(true);
    expect(v.data.gaps.some((g) => /freshness/.test(g.check))).toBe(true);
  });
  it("flags look-alike symbols as a disclosed gap", () => {
    const i = input();
    (i.pair.data as PairData).traded.symbol = "AMD";
    expect(runVerifier(i).data.gaps.some((g) => /impersonate/.test(g.check))).toBe(true);
  });
});

describe("report provenance and agent output handling", () => {
  it("rejects a Hermes brief whose fact sentences cite unknown claims", () => {
    const rep = assembleReport("run_x", "hermes", { block: 100, timestamp: 1 }, { pair: input().pair });
    expect(() => validateBrief({ sections: [{ heading: "h", sentences: [{ text: "made up", kind: "fact", claimIds: ["cl_nope"] }] }] }, rep)).toThrow(/cite existing claim/);
    const ok = validateBrief({ sections: [{ heading: "h", sentences: [{ text: "pool", kind: "fact", claimIds: ["cl_a"] }, { text: "seems thin", kind: "interpretation", claimIds: [] }] }] }, rep);
    expect(ok.author).toBe("hermes");
  });
  it("never exposes task token hashes or process output in the API view", () => {
    const v = publicTask({ id: "t", run_id: "r", specialist: "pair", executor: "hermes", status: "succeeded", depends_on: "[]", attempt: 1, token_hash: "secret-hash", input_json: null, output_json: null, error: null, process_json: JSON.stringify({ executor: "hermes", pid: 1, stdoutTail: "LEAK", stderrTail: "LEAK" }), started_at: null, finished_at: null });
    expect(JSON.stringify(v)).not.toMatch(/secret-hash|LEAK/);
  });
});
