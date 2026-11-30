import { describe, expect, it } from "vitest";
import { formatPpmAsPercent, formatUnitsExact, formatUnitsFixed, parseUnitsStrict, priceWad, rescale, returnPpm, valueUsdWad, WAD } from "@/lib/math/units";
import { getAmountOutV2 } from "@/lib/venues/v2math";

describe("decimal conversion", () => {
  it("parses user input into exact base units", () => {
    expect(parseUnitsStrict("10,000", 18)).toBe(10_000n * WAD);
    expect(parseUnitsStrict("0.000001", 6)).toBe(1n);
    expect(parseUnitsStrict("1.5", 6)).toBe(1_500_000n);
    expect(parseUnitsStrict(".25", 18)).toBe(WAD / 4n);
  });
  it("rejects precision beyond the token's decimals instead of rounding a position", () => {
    expect(() => parseUnitsStrict("0.0000001", 6)).toThrow(/decimal places/);
    expect(parseUnitsStrict("1.500000000", 6)).toBe(1_500_000n); // trailing zeros are fine
  });
  it("rejects malformed input", () => {
    for (const bad of ["", "-1", "1e18", "abc", "1.2.3", "0x10"]) expect(() => parseUnitsStrict(bad, 18)).toThrow();
  });
  it("formats exactly and with rounding", () => {
    expect(formatUnitsExact(2404235391n, 6)).toBe("2404.235391");
    expect(formatUnitsFixed(2404235391n, 6, 2)).toBe("2,404.24");
    expect(formatUnitsFixed(-1_005_000n, 6, 2)).toBe("-1.01");
    expect(formatUnitsFixed(0n, 18, 2)).toBe("0.00");
  });
  it("rescales between 18 and 6 decimals without float error", () => {
    expect(rescale(123_456_789_012_345_678_901n, 18, 6)).toBe(123_456_789n);
    expect(rescale(1n, 6, 18)).toBe(10n ** 12n);
  });
  it("prices across mixed decimals (18-dec token vs 6-dec USDG)", () => {
    // 1,000 TOKEN (18) vs 2,500 USDG (6) → 2.5 USDG per token
    expect(priceWad(1000n * WAD, 18, 2500n * 10n ** 6n, 6)).toBe((25n * WAD) / 10n);
  });
});

describe("returns", () => {
  it("computes ppm returns and formats them", () => {
    expect(returnPpm(100n, 110n)).toBe(100_000n);
    expect(formatPpmAsPercent(returnPpm(1956860n, 1677050n))).toBe("−14.30%");
    expect(returnPpm(0n, 5n)).toBeNull();
    expect(formatPpmAsPercent(null)).toBe("—");
  });
  it("keeps pair-denominated and USD returns distinct", () => {
    // token +2% vs stock while stock -20% in USD → USD mark ≈ -18.4%
    const pairStart = WAD, pairEnd = (WAD * 102n) / 100n;
    const usdStart = valueUsdWad(1000n * pairStart, 18, 200n * 10n ** 8n, 8);
    const usdEnd = valueUsdWad(1000n * pairEnd, 18, 160n * 10n ** 8n, 8);
    expect(returnPpm(pairStart, pairEnd)).toBe(20_000n);
    expect(returnPpm(usdStart, usdEnd)).toBe(-184_000n);
  });
});

describe("Uniswap V2 math", () => {
  it("matches the canonical getAmountOut", () => {
    // reserves from the recorded replay head (RIPE/NVDA)
    const out = getAmountOutV2(10_000n * WAD, 83_457_000_000_000_000_000_000n, 139_962_000_000_000_000_000n);
    const manual = (10_000n * WAD * 997n * 139_962_000_000_000_000_000n) / (83_457_000_000_000_000_000_000n * 1000n + 10_000n * WAD * 997n);
    expect(out).toBe(manual);
  });
  it("refuses empty pools", () => {
    expect(() => getAmountOutV2(1n, 0n, 1n)).toThrow(/LIQUIDITY/);
  });
});
