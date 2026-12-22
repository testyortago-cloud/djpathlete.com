// GENERATED from functions/src/study/ask-model.ts by scripts/gen-study-twins.mjs: do not edit, change the original.
// functions/src/study/ask-model.ts — one OpenRouter call for the Study writing steps: what it answered, whether it
// was cut off, and what it cost. No Anthropic fallback, which would hide an empty balance behind a second provider.
import { setTimeout as wait } from "node:timers/promises"
import { getOpenRouterClient, isDroppedStream } from "@/lib/ai/openrouter"

/**
 * OpenRouter list prices per token, read 2026-12-18. Used only when a response carries no cost.
 * Haiku costs five times this for a prompt over 100,000 tokens; no Study prompt to Haiku comes near that.
 * lib/study/estimate.ts holds the same figures (its test compares the two).
 */
export const SONNET_PRICE = { input: 2 / 1_000_000, output: 10 / 1_000_000 }
export const HAIKU_PRICE = { input: 0.1 / 1_000_000, output: 0.5 / 1_000_000 }

/**
 * Adds money already spent to an error, so whoever catches it can still record the cost. The error itself is kept:
 * its type and HTTP status decide the sentence Darren sees (failure-reason.ts).
 */
export function addCost(err: unknown, costUsd: number): Error & { costUsd: number } {
  const e = err instanceof Error ? err : new Error(String(err))
  return Object.assign(e, { costUsd: costOfError(e) + costUsd })
}

/** What was spent before this error was thrown. 0 when it carries no cost. */
export function costOfError(err: unknown): number {
  const cost = (err as { costUsd?: unknown } | null)?.costUsd
  return typeof cost === "number" ? cost : 0
}

/**
 * One try's limit for a short call: reading one picture, or tagging 20 passages. Each takes well under a minute; a
 * provider that hangs then fails the read with a reason, instead of holding it until the task's 30 minutes are up.
 */
export const SHORT_TRY_MS = 120_000

/** The waits before the second and the third try, when the provider does not say how long. */
const WAITS_MS = [1_000, 4_000]
const LONGEST_WAIT_MS = 20_000

/** A timeout, a clash, too many requests, the provider's own failure or a dropped connection: the same call may work. */
function mayWorkAgain(err: unknown): boolean {
  const status = (err as { status?: unknown } | null)?.status
  return typeof status === "number" ? [408, 409, 429].includes(status) || status >= 500 : isDroppedStream(err)
}

/** What Retry-After asks for, in seconds or as a date, and never more than LONGEST_WAIT_MS. Undefined when it cannot be read. */
function askedWaitMs(err: unknown): number | undefined {
  const asked = (err as { headers?: Headers }).headers?.get("retry-after")
  if (!asked) return undefined
  const seconds = Number(asked)
  const ms = Number.isNaN(seconds) ? Date.parse(asked) - Date.now() : seconds * 1_000
  return Number.isNaN(ms) ? undefined : Math.min(Math.max(ms, 0), LONGEST_WAIT_MS)
}

/**
 * Three tries at most. The client's own are off: it waits as long as Retry-After says, and `signal` does not end that wait.
 * A failure inside a whole 200 answer is not tried again: it is an answer, and may have cost money. An answer whose
 * connection breaks half way is sent again, so it may be paid for twice; what the broken one cost is not known.
 */
async function send(body: Record<string, unknown>, signal?: AbortSignal, timeoutMs?: number): Promise<unknown> {
  for (let tries = 0; ; tries++) {
    try {
      return await getOpenRouterClient().chat.completions.create(body as never, {
        signal,
        maxRetries: 0,
        ...(timeoutMs ? { timeout: timeoutMs } : {}),
      })
    } catch (err) {
      if (signal?.aborted || tries === WAITS_MS.length || !mayWorkAgain(err)) throw err
      const ms = askedWaitMs(err) ?? WAITS_MS[tries]
      const { status = "no connection" } = err as { status?: number }
      console.warn(`[study] a model call failed (${status}); trying again in ${ms / 1_000} s`)
      await wait(ms, undefined, { signal })
    }
  }
}

export async function askStudyModel(
  body: Record<string, unknown>,
  price: { input: number; output: number },
  /** Stops a call that is under way, and every later one given the same signal. What a stopped call cost is not known. */
  signal?: AbortSignal,
  /** How long one try may take. None by default: a long write-up chapter can take minutes. */
  timeoutMs?: number,
  /**
   * True for a caller that must have an answer to go on: a picture read as "" would say the file has no words. A 200
   * with no `choices` then throws. Every other caller gets `content: ""` and makes its own second try or fallback.
   */
  mustAnswer?: boolean,
): Promise<{ content: string; cutOff: boolean; costUsd: number }> {
  signal?.throwIfAborted()
  const res = (await send(body, signal, timeoutMs)) as {
    usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number } | null
    choices?: { message?: { content?: string | null }; finish_reason?: string | null; error?: ProviderError }[]
    error?: ProviderError
  }
  const usage = res.usage ?? {}
  const costUsd =
    typeof usage.cost === "number"
      ? usage.cost
      : (usage.prompt_tokens ?? 0) * price.input + (usage.completion_tokens ?? 0) * price.output
  const choice = res.choices?.[0]
  // OpenRouter can answer HTTP 200 with the provider's failure inside. That is a failed call, not an empty answer.
  const error = res.error ?? choice?.error
  if (error) {
    throw addCost(Object.assign(new Error(`OpenRouter: ${error.message}`), { status: error.code }), costUsd)
  }
  if (mustAnswer && !choice) throw addCost(new Error("OpenRouter: the answer had nothing in it"), costUsd)
  return { content: choice?.message?.content ?? "", cutOff: choice?.finish_reason === "length", costUsd }
}

type ProviderError = { code?: number | string; message?: string }

/** The JSON object in a model's answer, or null when there is none to read. */
export function parseJsonObject(content: string): Record<string, unknown> | null {
  const start = content.indexOf("{")
  const end = content.lastIndexOf("}")
  if (start === -1 || end < start) return null
  try {
    const v = JSON.parse(content.slice(start, end + 1))
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Text that cannot open or close one of our prompt blocks, so a passage can never reach outside its own. */
export function insideBlock(text: string): string {
  return text.replace(/<(?=\s*\/?\s*(?:passage|line|source|text)s?\b)/gi, "&lt;")
}
