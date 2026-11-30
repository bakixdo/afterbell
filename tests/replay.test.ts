import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { deriveReplay, verifyV3Reconstruction } from "@/lib/replay/engine";
import { getSqrtRatioAtTick, getTickAtSqrtRatio, simulateExactInput } from "@/lib/venues/v3math";
import type { ReplayCapture } from "@/lib/replay/types";
import { sessionAt } from "@/lib/stock/session";
import { symbolCollision } from "@/lib/stock/registry";

const file = readdirSync("data/replays").find((f) => f.endsWith(".json"))!;
const cap = JSON.parse(readFileSync(`data/replays/${file}`, "utf8")) as ReplayCapture;

describe("recorded mainnet replay", () => {
  it("is pinned, labelled and sourced", () => {
    expect(cap.label).toBe("Recorded mainnet replay");
    expect(cap.chainId).toBe(4663);
    expect(cap.pinnedBlock).toBeGreaterThan(cap.window.fromBlock);
    expect(cap.checks.every((c) => c.ok)).toBe(true);
    for (const s of cap.v2.syncs) expect(s.tx).toMatch(/^0x[0-9a-f]{64}$/);
  });
  it("re-derives every logged V3 swap exactly from the rolled-back tick map", () => {
    const v = verifyV3Reconstruction(cap);
    expect(v.checked).toBeGreaterThan(50);
    expect(v.mismatches).toEqual([]);
    expect(v.exact).toBe(v.checked);
  });
  it("is deterministic: same capture + size → identical timeline", () => {
    const a = deriveReplay(cap, { size: 10_000n * 10n ** 18n });
    const b = deriveReplay(cap, { size: 10_000n * 10n ** 18n });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.summary.exitCoverage.unavailable).toBe(0);
  });
  it("ends at the head state the capture checked against QuoterV2", () => {
    const d = deriveReplay(cap, { size: 10_000n * 10n ** 18n });
    const head = cap.checks.find((c) => c.id === "v3-math-vs-quoter")!;
    const quoted = head.detail.match(/QuoterV2 (\d+)/)![1];
    expect(d.points.at(-1)!.exit.usdgOut).toBe(quoted);
  });
  it("marks the market-hours feed stale over the weekend", () => {
    const d = deriveReplay(cap, { size: 10n ** 18n });
    const weekend = d.points.filter((p) => p.session === "closed" && (p.stockFeedAgeSec ?? 0) > 86_400);
    expect(weekend.length).toBeGreaterThan(0);
    expect(weekend.every((p) => p.stockFeedStale)).toBe(true);
  });
  it("larger positions get proportionally worse exits (price impact)", () => {
    const small = deriveReplay(cap, { size: 1_000n * 10n ** 18n }).points.at(-1)!;
    const big = deriveReplay(cap, { size: 50_000n * 10n ** 18n }).points.at(-1)!;
    const perTokenSmall = Number(small.exit.usdgOut) / 1_000, perTokenBig = Number(big.exit.usdgOut) / 50_000;
    expect(perTokenBig).toBeLessThan(perTokenSmall);
  });
});

describe("V3 math", () => {
  it("TickMath round-trips", () => {
    for (const t of [-887272, -200000, -1, 0, 1, 225491, 887272]) expect(getTickAtSqrtRatio(getSqrtRatioAtTick(t))).toBe(t);
  });
  it("flags swaps that would leave the reconstructed range instead of guessing", () => {
    const r = simulateExactInput({ sqrtPriceX96: getSqrtRatioAtTick(0), tick: 0, liquidity: 10n ** 18n, fee: 500, tickSpacing: 10, ticks: new Map(), coveredRange: [-100, 100] }, 10n ** 30n, false);
    expect(r.leftCoveredRange).toBe(true);
  });
});

describe("sessions and identity", () => {
  it("classifies US sessions (interpretation)", () => {
    expect(sessionAt(Date.UTC(2026, 10, 14, 18, 0) / 1000)).toBe("closed"); // Saturday
    expect(sessionAt(Date.UTC(2026, 10, 16, 15, 0) / 1000)).toBe("regular"); // Mon 10:00 ET
    expect(sessionAt(Date.UTC(2026, 10, 16, 22, 0) / 1000)).toBe("extended"); // Mon 17:00 ET
    expect(sessionAt(Date.UTC(2026, 10, 17, 6, 0) / 1000)).toBe("overnight"); // Tue 01:00 ET
    expect(sessionAt(Date.UTC(2026, 10, 26, 15, 0) / 1000)).toBe("closed"); // Thanksgiving
  });
  it("detects symbol impersonation by address, not symbol", () => {
    expect(symbolCollision("AMD", "0x4090d775457719e570c96a934363215a2b0d2e1a")).toMatch(/AMD Robinhood Stock Token/);
    expect(symbolCollision("NVDA", "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC")).toBeNull();
    expect(symbolCollision("USDG", "0x0000000000000000000000000000000000000001")).toMatch(/USDG/);
  });
});
