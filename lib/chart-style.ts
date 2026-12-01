/**
 * Recharts axis styling that still fits a 360px phone. Recharts' defaults (14px ticks, a 60px Y axis,
 * a 5px margin) push the date labels into each other and cut the newest point in half at the chart's
 * right edge. Spread X_AXIS / Y_AXIS onto the axes and pass CHART_MARGIN as the chart's `margin`.
 */
export const AXIS_TICK = { fontSize: 11, fill: "var(--muted-foreground)" }
export const X_AXIS = { tick: AXIS_TICK, tickLine: false, minTickGap: 12 } as const
export const Y_AXIS = { tick: AXIS_TICK, tickLine: false, axisLine: false, width: 36 } as const
/** Leaves room for a 6px end dot so the newest point is not clipped by the SVG edge. */
export const CHART_MARGIN = { top: 10, right: 12, bottom: 0, left: 0 }
