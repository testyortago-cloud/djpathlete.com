// lib/study/estimate.ts — what a Study write-up will cost, shown before anything is generated.

/** Rough tokens in an English word. */
export const TOKENS_PER_WORD = 1.35

/**
 * OpenRouter list prices in US dollars per million tokens, read 2026-12-18 (anthropic/claude-sonnet-5.5 writes,
 * anthropic/claude-haiku-5.5 checks). functions/src/study/ask-model.ts holds the same figures; a test compares them.
 */
export const PRICES_PER_MILLION = {
  sonnet: { input: 2, output: 10 },
  haiku: { input: 0.1, output: 0.5 },
}

/**
 * Sonnet reads the passages once and writes `outputTokens`, which must include its thinking as well as the lines.
 * The support check sends every line back with the passages it cites: counted as the passages twice over plus the
 * lines, answered with about a quarter as many tokens as the lines. That also covers the checker's instructions, sent
 * again with every 5 lines. It is a small part of the total either way.
 */
export function estimateGenerationCost({
  passageWords,
  outputTokens,
}: {
  passageWords: number
  outputTokens: number
}): { usd: number; label: string } {
  const passageTokens = passageWords * TOKENS_PER_WORD
  const { sonnet, haiku } = PRICES_PER_MILLION
  const write = passageTokens * sonnet.input + outputTokens * sonnet.output
  const check = (2 * passageTokens + outputTokens) * haiku.input + (outputTokens / 4) * haiku.output
  const usd = (write + check) / 1_000_000
  return { usd, label: costLabel(usd) }
}

/** Rounded up to the cent, never down. */
export function costLabel(usd: number): string {
  if (usd < 0.01) return "less than $0.01"
  // The tiny step back keeps an exact amount exact: 0.07 * 100 is 7.000000000000001 in floating point.
  return `about $${(Math.ceil(usd * 100 - 1e-9) / 100).toFixed(2)}`
}

export const COST_CHANGED = "The cost has changed. Please check it again."

/** A cent dearer, or more, than the cost that was shown and accepted: the run must not start. */
export const costsMore = (estimate: { usd: number }, shownUsd: number) =>
  // The tiny step keeps floating point from hiding an exact cent.
  estimate.usd - shownUsd >= 0.01 - 1e-9
