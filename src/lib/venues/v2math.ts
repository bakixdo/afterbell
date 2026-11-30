/** Canonical Uniswap V2 constant-product math (v2-periphery UniswapV2Library). */

export function getAmountOutV2(amountIn: bigint, reserveIn: bigint, reserveOut: bigint, feeBps = 30n): bigint {
  if (amountIn <= 0n) throw new Error("INSUFFICIENT_INPUT_AMOUNT");
  if (reserveIn <= 0n || reserveOut <= 0n) throw new Error("INSUFFICIENT_LIQUIDITY");
  const amountInWithFee = amountIn * (10_000n - feeBps);
  const numerator = amountInWithFee * reserveOut;
  const denominator = reserveIn * 10_000n + amountInWithFee;
  return numerator / denominator;
}

/** Swap fee paid on the input leg, in input-token base units. */
export function v2FeePaid(amountIn: bigint, feeBps = 30n): bigint {
  return (amountIn * feeBps) / 10_000n;
}

/** Output with no fee and no price impact (marginal price) — used to itemize impact. */
export function v2SpotOut(amountIn: bigint, reserveIn: bigint, reserveOut: bigint): bigint {
  if (reserveIn === 0n) return 0n;
  return (amountIn * reserveOut) / reserveIn;
}
