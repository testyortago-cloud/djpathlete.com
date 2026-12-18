// GENERATED from functions/src/study/failure-reason.ts by scripts/gen-study-twins.mjs: do not edit, change the original.
// functions/src/study/failure-reason.ts — the plain sentence Darren sees on a file that could not be read, or a write-up that failed.
// Raw error text never reaches the row: it is logged instead.

/** A reader's own, already-plain explanation ("This file is damaged."). Its message is shown as is. */
export class StudyReadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "StudyReadError"
  }
}

export const AI_BALANCE_EMPTY = "The AI balance is empty. Top it up, then press Try again."
export const GENERIC_FAILURE = "Something went wrong reading this file. Press Try again."

/**
 * True when the error, or anything down its cause chain, carries HTTP 402. OpenRouter's SDK error has `.status`;
 * ProviderFallbackError keeps the OpenRouter error as `.cause`.
 */
export function isPaymentRequired(err: unknown): boolean {
  for (let e = err, depth = 0; e && typeof e === "object" && depth < 5; depth++) {
    const o = e as { status?: unknown; statusCode?: unknown; cause?: unknown }
    if (o.status === 402 || o.statusCode === 402) return true
    e = o.cause
  }
  return false
}

/** `generic` is the sentence for anything unexpected; a write-up passes its own. */
export function studyFailureReason(err: unknown, generic = GENERIC_FAILURE): string {
  if (err instanceof StudyReadError) return err.message
  if (isPaymentRequired(err)) return AI_BALANCE_EMPTY
  return generic
}
