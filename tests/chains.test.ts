import { describe, expect, it } from "vitest";
import { getAddress, zeroAddress, type Address } from "viem";
import { CHAINS, chainById, chainByKey, chainRpcUrl, explorerUrl } from "@/lib/config/chains";
import { MAINNET } from "@/lib/config/networks";
import { DYNAMIC_FEE_FLAG, explainV4Error, sortCurrencies, v4PoolId } from "@/lib/venues/v4";

const addressesIn = (o: unknown): string[] =>
  typeof o === "string" ? (/^0x[0-9a-fA-F]{40}$/.test(o) ? [o] : []) : o && typeof o === "object" ? Object.values(o).flatMap(addressesIn) : [];

describe("chain profiles", () => {
  it("every address is EIP-55 checksummed", () => {
    for (const ch of Object.values(CHAINS)) for (const a of addressesIn(ch)) expect(getAddress(a.toLowerCase())).toBe(a);
  });

  it("chain IDs are unique and resolvable", () => {
    const ids = Object.values(CHAINS).map((c) => c.chainId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of Object.values(CHAINS)) expect(chainById(c.chainId)).toBe(c);
    expect(chainById(1)).toBeNull();
  });

  it("Robinhood profile is exactly the existing mainnet config", () => {
    const rh = CHAINS.robinhood;
    expect(rh.chainId).toBe(4663);
    expect(rh.quote.address).toBe(MAINNET.USDG.address);
    expect(rh.wrappedNative.address).toBe(MAINNET.WETH.address);
    expect(rh.uniswap.v2Factory).toBe(MAINNET.uniswap.v2Factory);
    expect(rh.uniswap.v3Factory).toBe(MAINNET.uniswap.v3Factory);
    expect(rh.uniswap.v3QuoterV2).toBe(MAINNET.uniswap.v3QuoterV2);
    expect(rh.stockTokens).toBe(true);
    expect(chainByKey(undefined)).toBe(rh);
  });

  it("Elysium profile has its verified identity", () => {
    const e = CHAINS.elysium;
    expect(e.chainId).toBe(99901);
    expect(e.quote).toMatchObject({ symbol: "USDC", decimals: 6 });
    expect(e.wrappedNative).toMatchObject({ symbol: "WHYPE", decimals: 18 });
    expect(e.stockTokens).toBe(false);
    expect(e.uniswap.v4).toBeDefined();
  });

  it("rejects unknown chains and builds explorer links", () => {
    expect(() => chainByKey("solana")).toThrow(/Unknown chain/);
    expect(explorerUrl(CHAINS.robinhood, "block", 5)).toBe("https://robinhoodchain.blockscout.com/block/5");
  });

  it("per-chain RPC override wins over the public endpoint", () => {
    const prev = process.env.RPC_URL_ELYSIUM;
    process.env.RPC_URL_ELYSIUM = "https://example.invalid/rpc";
    expect(chainRpcUrl(CHAINS.elysium)).toBe("https://example.invalid/rpc");
    if (prev === undefined) delete process.env.RPC_URL_ELYSIUM;
    else process.env.RPC_URL_ELYSIUM = prev;
    expect(chainRpcUrl(CHAINS.elysium)).toBe(prev ?? CHAINS.elysium.publicRpc);
  });
});

describe("uniswap v4 helpers", () => {
  const usdc = CHAINS.elysium.quote.address;

  it("sorts currencies numerically, native first", () => {
    expect(sortCurrencies(usdc, zeroAddress)).toEqual([zeroAddress, usdc]);
    expect(sortCurrencies(zeroAddress, usdc)).toEqual([zeroAddress, usdc]);
  });

  it("pool id matches an on-chain Initialize event (native HYPE / USDC, fee 25%, spacing 60)", () => {
    // PoolManager Initialize log, Elysium block 0x7ae78, tx 0x4d978bb2…9b54.
    const id = v4PoolId({ currency0: zeroAddress, currency1: usdc, fee: 250000, tickSpacing: 60, hooks: zeroAddress as Address });
    expect(id).toBe("0x4b063c3b665c99786d8cb0236870b91bf4774dd0e492596eba8df93a8f32ad4d");
  });

  it("dynamic-fee flag is LPFeeLibrary's", () => {
    expect(DYNAMIC_FEE_FLAG).toBe(8388608);
  });

  it("explains quoter reverts in plain words", () => {
    const wrap = (data: string) => Object.assign(new Error("reverted"), { cause: { message: "inner", data } });
    expect(explainV4Error(wrap("0x6190b2b0" + "00".repeat(64) + "7a5ed734")).message).toMatch(/cannot absorb this size/);
    expect(explainV4Error(wrap("0x486aa307")).message).toMatch(/not initialized/);
    expect(explainV4Error(wrap("0x6190b2b0")).message).toMatch(/reverted inside the V4 pool/);
    expect(explainV4Error(new Error("timeout")).message).toBe("timeout");
  });
});
