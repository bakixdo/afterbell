/**
 * AFTERBELL mark: six bars (the six agents) under a brass bell curve —
 * the closing bell, read as a market chart.
 */
export const MARK_BARS: [number, number, number][] = [
  [6, 44, 13], [15, 32, 25], [24, 20, 37], [34, 20, 37], [43, 32, 25], [52, 44, 13],
];
export const MARK_CURVE = "M3 40 C16 38 20 8 32 8 S48 38 61 40";

export function Mark({ size = 22, title, curve = "var(--brass)" }: { size?: number; title?: string; curve?: string }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} role={title ? "img" : undefined} aria-hidden={title ? undefined : true} aria-label={title} focusable="false">
      <g fill="currentColor">{MARK_BARS.map(([x, y, h]) => <rect key={x} x={x} y={y} width="6" height={h} rx="3" />)}</g>
      <path d={MARK_CURVE} fill="none" stroke={curve} strokeWidth="3.4" strokeLinecap="round" />
    </svg>
  );
}
