import { describe, expect, it } from "vitest";
import { redact, redactDeep } from "@/lib/redact";

describe("secret redaction", () => {
  it("strips RPC API keys from viem-style error text", () => {
    const msg = 'HTTP request failed.\n\nStatus: 429\nURL: https://robinhood-mainnet.g.alchemy.com/v2/AbCdEf123SECRETkey\nRequest body: {"method":"eth_call"}';
    const out = redact(new Error(msg), 1000);
    expect(out).not.toMatch(/SECRET/);
    expect(out).toContain("https://robinhood-mainnet.g.alchemy.com/…");
  });
  it("strips key/token query params and works on nested objects", () => {
    const o = redactDeep({ a: { reason: "failed at wss://node.example/ws?apikey=XYZ" }, n: 1 });
    expect(JSON.stringify(o)).not.toMatch(/XYZ/);
    expect(o.n).toBe(1);
  });
  it("keeps ordinary messages intact", () => {
    expect(redact("route returns zero output")).toBe("route returns zero output");
  });
});
