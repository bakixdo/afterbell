/**
 * Integer base-unit arithmetic. All amounts that drive a claim are bigint base
 * units; floats are only produced for display (`toDisplayNumber`) and charts.
 */

export const WAD = 10n ** 18n;

/** Parse a user-entered decimal string ("1,250.5") into base units. Throws on bad input. */
export function parseUnitsStrict(input: string, decimals: number): bigint {
  const s = input.trim().replace(/[_,\s]/g, "");
  if (!/^\d+(\.\d+)?$/.test(s) && !/^\.\d+$/.test(s)) throw new Error(`Not a positive decimal amount: "${input}"`);
  const [wholeRaw, frac = ""] = s.split(".");
  const whole = wholeRaw === "" ? "0" : wholeRaw;
  if (frac.length > decimals) {
    // Reject silently-truncated precision rather than rounding a user's position.
    if (/[^0]/.test(frac.slice(decimals))) throw new Error(`Amount has more than ${decimals} decimal places`);
  }
  const fracPadded = (frac + "0".repeat(decimals)).slice(0, decimals);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fracPadded || "0");
}

/** Exact decimal string of base units (no float). */
export function formatUnitsExact(value: bigint, decimals: number): string {
  const neg = value < 0n;
  const v = neg ? -value : value;
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  const frac = (v % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? "." + frac : ""}`;
}

/** Round base units to `places` decimal places (half-up) and format with grouping. */
export function formatUnitsFixed(value: bigint, decimals: number, places: number): string {
  const neg = value < 0n;
  let v = neg ? -value : value;
  if (places < decimals) {
    const drop = 10n ** BigInt(decimals - places);
    v = (v + drop / 2n) / drop;
  } else if (places > decimals) {
    v = v * 10n ** BigInt(places - decimals);
  }
  const base = 10n ** BigInt(places);
  const whole = (v / base).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = places > 0 ? "." + (v % base).toString().padStart(places, "0") : "";
  return `${neg && v !== 0n ? "-" : ""}${whole}${frac}`;
}

/** Lossy conversion for display/charting only. */
export function toDisplayNumber(value: bigint, decimals: number): number {
  return Number(formatUnitsExact(value, decimals));
}

/** Rescale an amount between decimal bases, truncating toward zero. */
export function rescale(value: bigint, fromDecimals: number, toDecimals: number): bigint {
  if (toDecimals === fromDecimals) return value;
  if (toDecimals > fromDecimals) return value * 10n ** BigInt(toDecimals - fromDecimals);
  return value / 10n ** BigInt(fromDecimals - toDecimals);
}

/** a*b/den with floor rounding (all bigint). */
export function mulDiv(a: bigint, b: bigint, den: bigint): bigint {
  if (den === 0n) throw new Error("mulDiv: division by zero");
  return (a * b) / den;
}

/**
 * Price of `base` denominated in `quote`, as a WAD (1e18) fixed-point number,
 * from reserves held in each token's own base units.
 *   price = (reserveQuote / 10^dq) / (reserveBase / 10^db)
 */
export function priceWad(reserveBase: bigint, baseDecimals: number, reserveQuote: bigint, quoteDecimals: number): bigint {
  if (reserveBase === 0n) return 0n;
  return (reserveQuote * 10n ** BigInt(baseDecimals) * WAD) / (reserveBase * 10n ** BigInt(quoteDecimals));
}

/**
 * Relative return between two WAD-scaled values, in basis points (1e-4), truncated.
 * Returns null when the starting value is zero (undefined return).
 */
export function returnBps(start: bigint, end: bigint): bigint | null {
  if (start === 0n) return null;
  return ((end - start) * 10_000n) / start;
}

/** Return as a parts-per-million integer for finer display (null when undefined). */
export function returnPpm(start: bigint, end: bigint): bigint | null {
  if (start === 0n) return null;
  return ((end - start) * 1_000_000n) / start;
}

export function formatPpmAsPercent(ppm: bigint | null, places = 2): string {
  if (ppm === null) return "—";
  const sign = ppm > 0n ? "+" : ppm < 0n ? "−" : "";
  const abs = ppm < 0n ? -ppm : ppm;
  // ppm → percent with `places` decimals: percent = ppm / 10_000
  const scale = 10n ** BigInt(places);
  const v = (abs * scale + 5_000n) / 10_000n;
  const whole = v / scale;
  const frac = places ? "." + (v % scale).toString().padStart(places, "0") : "";
  return `${sign}${whole}${frac}%`;
}

/** Chainlink answers are int256 with `decimals`; convert a token amount (tokenDecimals) to USD in 1e18. */
export function valueUsdWad(amount: bigint, tokenDecimals: number, priceAnswer: bigint, priceDecimals: number): bigint {
  return (amount * priceAnswer * WAD) / (10n ** BigInt(tokenDecimals) * 10n ** BigInt(priceDecimals));
}

/** Serialize bigints inside plain objects for JSON storage. */
export function jsonSafe<T>(v: T): unknown {
  return JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));
}
