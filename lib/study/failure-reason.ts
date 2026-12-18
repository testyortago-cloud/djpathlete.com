// lib/study/failure-reason.ts — TWIN of the empty-balance part of functions/src/study/failure-reason.ts (functions/
// cannot import lib/). __tests__/lib/study/failure-reason.test.ts compares the two.

export const AI_BALANCE_EMPTY = "The AI balance is empty. Top it up, then press Try again."

/** True when the error, or anything down its cause chain, carries HTTP 402. */
export function isPaymentRequired(err: unknown): boolean {
  for (let e = err, depth = 0; e && typeof e === "object" && depth < 5; depth++) {
    const o = e as { status?: unknown; statusCode?: unknown; cause?: unknown }
    if (o.status === 402 || o.statusCode === 402) return true
    e = o.cause
  }
  return false
}
