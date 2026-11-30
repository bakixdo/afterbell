/**
 * Uniswap V3 swap math, ported 1:1 from v3-core (TickMath, FullMath,
 * SqrtPriceMath, SwapMath, SwapMath loop in UniswapV3Pool.swap) using bigint.
 *
 * Used to (a) reproduce historical exits from a tick map reconstructed out of
 * Mint/Burn logs and (b) cross-check live QuoterV2 results. Tested against
 * QuoterV2 at a pinned block in tests/v3math.test.ts and in the capture script.
 */

export const Q96 = 1n << 96n;
export const MIN_TICK = -887272;
export const MAX_TICK = 887272;
export const MIN_SQRT_RATIO = 4295128739n;
export const MAX_SQRT_RATIO = 1461446703485210103287273052203988822378723970342n;
const MAX_UINT256 = (1n << 256n) - 1n;

export function mulDiv(a: bigint, b: bigint, d: bigint): bigint {
  return (a * b) / d;
}
export function mulDivRoundingUp(a: bigint, b: bigint, d: bigint): bigint {
  const p = a * b;
  return p % d === 0n ? p / d : p / d + 1n;
}
function divRoundingUp(a: bigint, b: bigint): bigint {
  return a % b === 0n ? a / b : a / b + 1n;
}

export function getSqrtRatioAtTick(tick: number): bigint {
  const absTick = BigInt(Math.abs(tick));
  if (absTick > BigInt(MAX_TICK)) throw new Error("T");
  let ratio = (absTick & 0x1n) !== 0n ? 0xfffcb933bd6fad37aa2d162d1a594001n : 0x100000000000000000000000000000000n;
  const m: [bigint, bigint][] = [
    [0x2n, 0xfff97272373d413259a46990580e213an],
    [0x4n, 0xfff2e50f5f656932ef12357cf3c7fdccn],
    [0x8n, 0xffe5caca7e10e4e61c3624eaa0941cd0n],
    [0x10n, 0xffcb9843d60f6159c9db58835c926644n],
    [0x20n, 0xff973b41fa98c081472e6896dfb254c0n],
    [0x40n, 0xff2ea16466c96a3843ec78b326b52861n],
    [0x80n, 0xfe5dee046a99a2a811c461f1969c3053n],
    [0x100n, 0xfcbe86c7900a88aedcffc83b479aa3a4n],
    [0x200n, 0xf987a7253ac413176f2b074cf7815e54n],
    [0x400n, 0xf3392b0822b70005940c7a398e4b70f3n],
    [0x800n, 0xe7159475a2c29b7443b29c7fa6e889d9n],
    [0x1000n, 0xd097f3bdfd2022b8845ad8f792aa5825n],
    [0x2000n, 0xa9f746462d870fdf8a65dc1f90e061e5n],
    [0x4000n, 0x70d869a156d2a1b890bb3df62baf32f7n],
    [0x8000n, 0x31be135f97d08fd981231505542fcfa6n],
    [0x10000n, 0x9aa508b5b7a84e1c677de54f3e99bc9n],
    [0x20000n, 0x5d6af8dedb81196699c329225ee604n],
    [0x40000n, 0x2216e584f5fa1ea926041bedfe98n],
    [0x80000n, 0x48a170391f7dc42444e8fa2n],
  ];
  for (const [bit, mul] of m) if ((absTick & bit) !== 0n) ratio = (ratio * mul) >> 128n;
  if (tick > 0) ratio = MAX_UINT256 / ratio;
  return (ratio >> 32n) + (ratio % (1n << 32n) === 0n ? 0n : 1n);
}

function getAmount0Delta(sqrtA: bigint, sqrtB: bigint, liquidity: bigint, roundUp: boolean): bigint {
  if (sqrtA > sqrtB) [sqrtA, sqrtB] = [sqrtB, sqrtA];
  const numerator1 = liquidity << 96n;
  const numerator2 = sqrtB - sqrtA;
  return roundUp
    ? divRoundingUp(mulDivRoundingUp(numerator1, numerator2, sqrtB), sqrtA)
    : mulDiv(numerator1, numerator2, sqrtB) / sqrtA;
}
function getAmount1Delta(sqrtA: bigint, sqrtB: bigint, liquidity: bigint, roundUp: boolean): bigint {
  if (sqrtA > sqrtB) [sqrtA, sqrtB] = [sqrtB, sqrtA];
  return roundUp ? mulDivRoundingUp(liquidity, sqrtB - sqrtA, Q96) : mulDiv(liquidity, sqrtB - sqrtA, Q96);
}
function getNextSqrtPriceFromAmount0RoundingUp(sqrtP: bigint, liquidity: bigint, amount: bigint, add: boolean): bigint {
  if (amount === 0n) return sqrtP;
  const numerator1 = liquidity << 96n;
  if (add) {
    const product = amount * sqrtP;
    if (product / amount === sqrtP) {
      const denominator = numerator1 + product;
      if (denominator >= numerator1) return mulDivRoundingUp(numerator1, sqrtP, denominator);
    }
    return divRoundingUp(numerator1, numerator1 / sqrtP + amount);
  }
  const product = amount * sqrtP;
  const denominator = numerator1 - product;
  return mulDivRoundingUp(numerator1, sqrtP, denominator);
}
function getNextSqrtPriceFromAmount1RoundingDown(sqrtP: bigint, liquidity: bigint, amount: bigint, add: boolean): bigint {
  if (add) return sqrtP + (amount << 96n) / liquidity;
  const quotient = divRoundingUp(amount << 96n, liquidity);
  return sqrtP - quotient;
}
function getNextSqrtPriceFromInput(sqrtP: bigint, liquidity: bigint, amountIn: bigint, zeroForOne: boolean): bigint {
  return zeroForOne
    ? getNextSqrtPriceFromAmount0RoundingUp(sqrtP, liquidity, amountIn, true)
    : getNextSqrtPriceFromAmount1RoundingDown(sqrtP, liquidity, amountIn, true);
}

function getNextSqrtPriceFromOutput(sqrtP: bigint, liquidity: bigint, amountOut: bigint, zeroForOne: boolean): bigint {
  return zeroForOne
    ? getNextSqrtPriceFromAmount1RoundingDown(sqrtP, liquidity, amountOut, false)
    : getNextSqrtPriceFromAmount0RoundingUp(sqrtP, liquidity, amountOut, false);
}

/**
 * SwapMath.computeSwapStep. amountRemaining > 0 = exact input, < 0 = exact output.
 * feePips: 500 = 0.05%.
 */
export function computeSwapStep(sqrtCurrent: bigint, sqrtTarget: bigint, liquidity: bigint, amountRemaining: bigint, feePips: number) {
  const zeroForOne = sqrtCurrent >= sqrtTarget;
  const exactIn = amountRemaining >= 0n;
  const fee = BigInt(feePips);
  let sqrtNext: bigint;
  let amountIn = 0n;
  let amountOut = 0n;
  if (exactIn) {
    const amountRemainingLessFee = mulDiv(amountRemaining, 1_000_000n - fee, 1_000_000n);
    amountIn = zeroForOne ? getAmount0Delta(sqrtTarget, sqrtCurrent, liquidity, true) : getAmount1Delta(sqrtCurrent, sqrtTarget, liquidity, true);
    sqrtNext = amountRemainingLessFee >= amountIn ? sqrtTarget : getNextSqrtPriceFromInput(sqrtCurrent, liquidity, amountRemainingLessFee, zeroForOne);
  } else {
    amountOut = zeroForOne ? getAmount1Delta(sqrtTarget, sqrtCurrent, liquidity, false) : getAmount0Delta(sqrtCurrent, sqrtTarget, liquidity, false);
    sqrtNext = -amountRemaining >= amountOut ? sqrtTarget : getNextSqrtPriceFromOutput(sqrtCurrent, liquidity, -amountRemaining, zeroForOne);
  }
  const max = sqrtTarget === sqrtNext;
  if (zeroForOne) {
    amountIn = max && exactIn ? amountIn : getAmount0Delta(sqrtNext, sqrtCurrent, liquidity, true);
    amountOut = max && !exactIn ? amountOut : getAmount1Delta(sqrtNext, sqrtCurrent, liquidity, false);
  } else {
    amountIn = max && exactIn ? amountIn : getAmount1Delta(sqrtCurrent, sqrtNext, liquidity, true);
    amountOut = max && !exactIn ? amountOut : getAmount0Delta(sqrtCurrent, sqrtNext, liquidity, false);
  }
  if (!exactIn && amountOut > -amountRemaining) amountOut = -amountRemaining;
  const feeAmount = exactIn && sqrtNext !== sqrtTarget ? amountRemaining - amountIn : mulDivRoundingUp(amountIn, fee, 1_000_000n - fee);
  return { sqrtNext, amountIn, amountOut, feeAmount };
}

/** Back-compat helper for exact-input steps. */
export function computeSwapStepExactIn(sqrtCurrent: bigint, sqrtTarget: bigint, liquidity: bigint, amountRemaining: bigint, feePips: number) {
  return computeSwapStep(sqrtCurrent, sqrtTarget, liquidity, amountRemaining, feePips);
}

export interface V3PoolState {
  sqrtPriceX96: bigint;
  tick: number;
  liquidity: bigint;
  fee: number;
  tickSpacing: number;
  /** Initialized ticks → liquidityNet. Must cover the price range the swap traverses. */
  ticks: Map<number, bigint>;
  /** Tick range for which `ticks` is known to be complete. */
  coveredRange: [number, number];
}

export interface V3SwapResult {
  amountIn: bigint;
  amountOut: bigint;
  feePaid: bigint;
  sqrtPriceAfter: bigint;
  tickAfter: number;
  ticksCrossed: number;
  /** True when the swap needed ticks outside the covered (reconstructed) range. */
  leftCoveredRange: boolean;
  /** True when the pool ran out of liquidity before the input was consumed. */
  exhausted: boolean;
}

/** floor division for possibly negative ints */
function floorDiv(a: number, b: number): number {
  return Math.floor(a / b);
}

/**
 * TickBitmap.nextInitializedTickWithinOneWord, over a sorted set of compressed
 * initialized ticks. Returns the next tick and whether it is initialized.
 */
function nextInitializedTickWithinOneWord(sortedCompressed: number[], tick: number, tickSpacing: number, lte: boolean): { next: number; initialized: boolean } {
  let compressed = floorDiv(tick, tickSpacing);
  if (lte) {
    const wordPos = compressed >> 8;
    const bitPos = ((compressed % 256) + 256) % 256;
    const wordStart = compressed - bitPos;
    // greatest initialized compressed tick in [wordStart, compressed]
    let found: number | undefined;
    for (let i = sortedCompressed.length - 1; i >= 0; i--) {
      const c = sortedCompressed[i];
      if (c <= compressed) { if (c >= wordStart && (c >> 8) === wordPos) found = c; break; }
    }
    return found !== undefined ? { next: found * tickSpacing, initialized: true } : { next: wordStart * tickSpacing, initialized: false };
  }
  compressed += 1;
  const wordPos = compressed >> 8;
  const bitPos = ((compressed % 256) + 256) % 256;
  const wordEnd = compressed + (255 - bitPos);
  let found: number | undefined;
  for (let i = 0; i < sortedCompressed.length; i++) {
    const c = sortedCompressed[i];
    if (c >= compressed) { if (c <= wordEnd && (c >> 8) === wordPos) found = c; break; }
  }
  return found !== undefined ? { next: found * tickSpacing, initialized: true } : { next: wordEnd * tickSpacing, initialized: false };
}

/** TickMath.getTickAtSqrtRatio via binary search on getSqrtRatioAtTick (exact). */
export function getTickAtSqrtRatio(sqrtP: bigint): number {
  let lo = MIN_TICK, hi = MAX_TICK;
  while (lo < hi) {
    const mid = Math.floor((lo + hi + 1) / 2);
    if (getSqrtRatioAtTick(mid) <= sqrtP) lo = mid; else hi = mid - 1;
  }
  return lo;
}

/**
 * Simulate a swap through the pool state, mirroring UniswapV3Pool.swap.
 * amountSpecified > 0 = exact input, < 0 = exact output. Optional sqrtPriceLimitX96.
 */
export function simulateSwap(state: V3PoolState, amountSpecified: bigint, zeroForOne: boolean, sqrtPriceLimitX96?: bigint): V3SwapResult {
  const sortedCompressed = [...state.ticks.keys()].map((t) => t / state.tickSpacing).sort((a, b) => a - b);
  const exactIn = amountSpecified > 0n;
  let sqrtP = state.sqrtPriceX96;
  let tick = state.tick;
  let L = state.liquidity;
  let remaining = amountSpecified;
  let calculated = 0n; // output for exactIn, input for exactOut
  let fees = 0n;
  let crossed = 0;
  let leftCoveredRange = false;
  const limit = sqrtPriceLimitX96 ?? (zeroForOne ? MIN_SQRT_RATIO + 1n : MAX_SQRT_RATIO - 1n);

  while (remaining !== 0n && sqrtP !== limit) {
    let { next, initialized } = nextInitializedTickWithinOneWord(sortedCompressed, tick, state.tickSpacing, zeroForOne);
    if (next < MIN_TICK) next = MIN_TICK;
    if (next > MAX_TICK) next = MAX_TICK;
    if (next < state.coveredRange[0] || next > state.coveredRange[1]) { leftCoveredRange = true; break; }
    const sqrtNext = getSqrtRatioAtTick(next);
    const sqrtTarget = (zeroForOne ? sqrtNext < limit : sqrtNext > limit) ? limit : sqrtNext;
    const step = computeSwapStep(sqrtP, sqrtTarget, L, remaining, state.fee);
    if (exactIn) {
      remaining -= step.amountIn + step.feeAmount;
      calculated += step.amountOut;
    } else {
      remaining += step.amountOut;
      calculated += step.amountIn + step.feeAmount;
    }
    fees += step.feeAmount;
    sqrtP = step.sqrtNext;
    if (sqrtP === sqrtNext) {
      if (initialized) {
        let net = state.ticks.get(next) ?? 0n;
        if (zeroForOne) net = -net;
        L = L + net;
        if (L < 0n) throw new Error("negative liquidity — tick map inconsistent");
        crossed++;
      }
      tick = zeroForOne ? next - 1 : next;
    } else {
      tick = getTickAtSqrtRatio(sqrtP);
    }
  }
  const consumedIn = exactIn ? amountSpecified - remaining : calculated;
  const out = exactIn ? calculated : -amountSpecified + remaining;
  return {
    amountIn: consumedIn,
    amountOut: out,
    feePaid: fees,
    sqrtPriceAfter: sqrtP,
    tickAfter: tick,
    ticksCrossed: crossed,
    leftCoveredRange,
    exhausted: remaining !== 0n && !leftCoveredRange && sqrtPriceLimitX96 === undefined,
  };
}

/** Simulate an exact-input swap (full size, no price limit). */
export function simulateExactInput(state: V3PoolState, amountIn: bigint, zeroForOne: boolean): V3SwapResult {
  return simulateSwap(state, amountIn, zeroForOne);
}

/** Active liquidity implied by a tick map at `tick` (sum of liquidityNet for initialized ticks ≤ tick). */
export function activeLiquidityFromTicks(ticks: Map<number, bigint>, tick: number): bigint {
  let L = 0n;
  for (const [t, net] of ticks) if (t <= tick) L += net;
  return L;
}

/** Mid price of token0 in token1, as WAD, adjusted for decimals. */
export function midPriceWad(sqrtPriceX96: bigint, dec0: number, dec1: number): bigint {
  // price1per0 = sqrtP^2 / 2^192 * 10^(dec0-dec1)
  const num = sqrtPriceX96 * sqrtPriceX96 * 10n ** 18n * 10n ** BigInt(dec0);
  return num / (1n << 192n) / 10n ** BigInt(dec1);
}
