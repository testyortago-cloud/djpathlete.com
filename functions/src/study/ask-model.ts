// functions/src/study/ask-model.ts — one OpenRouter call for the Study writing steps: what it answered, whether it
// was cut off, and what it cost. No Anthropic fallback, which would hide an empty balance behind a second provider.
import { getOpenRouterClient } from "../ai/openrouter.js"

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

export async function askStudyModel(
  body: Record<string, unknown>,
  price: { input: number; output: number },
  /** Stops a call that is under way, and every later one given the same signal. What a stopped call cost is not known. */
  signal?: AbortSignal,
): Promise<{ content: string; cutOff: boolean; costUsd: number }> {
  signal?.throwIfAborted()
  const res = (await getOpenRouterClient().chat.completions.create(body as never, { signal })) as {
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
