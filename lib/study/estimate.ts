// lib/study/estimate.ts — what a Study write-up will cost, shown before anything is generated.

/** Rough tokens in an English word. */
export const TOKENS_PER_WORD = 1.35

/**
 * OpenRouter list prices in US dollars per million tokens, read 2026-12-18 (anthropic/claude-sonnet-5.5 writes
 * and checks, anthropic/claude-haiku-5.5 has the small jobs). functions/src/study/ask-model.ts holds the same figures;
 * a test compares them.
 */
export const PRICES_PER_MILLION = {
  sonnet: { input: 2, output: 10 },
  haiku: { input: 0.1, output: 0.5 },
}

/** 400 words (MAX_PASSAGE_WORDS in functions/src/study/chunk.ts) at the rate below. On real write-ups a line cited 100 to 710. */
export const MOST_PASSAGE_TOKENS = 1_100
/** Slides are full of numbers, signs and short lines, so they have more tokens a word than prose (2.7 measured). */
export const CHECKED_TOKENS_PER_WORD = 2.7

/**
 * What checking `lines` lines costs: Sonnet reads the passages each cites, `passageTokens` in all. For the line itself,
 * its share of the instructions (sent with every 5 lines) and its verdict, a real line took about 200 tokens in and 20
 * out (18 December 2026); 250 and 40 are allowed for.
 *
 * Every kind's cost comes through here, so this is the place to say what none of them counts: a second try at writing,
 * after an answer that came back cut off or could not be read. It costs about as much again as that one writing call,
 * or up to twice its answer after a cut-off.
 */
export const checkCost = (lines: number, passageTokens: number) =>
  ((passageTokens + 250 * lines) * PRICES_PER_MILLION.sonnet.input + 40 * lines * PRICES_PER_MILLION.sonnet.output) /
  1_000_000

/**
 * Sonnet reads the passages once and writes `outputTokens`, which must include its thinking as well as the lines. Then
 * each of at most `lines` lines is checked beside the passages it cites: counted as the passages twice over, or as one
 * of the longest there can be for each line when that is less.
 */
export function estimateGenerationCost({
  passageWords,
  outputTokens,
  lines,
}: {
  passageWords: number
  outputTokens: number
  lines: number
}): { usd: number; label: string } {
  const { sonnet } = PRICES_PER_MILLION
  const write = (passageWords * TOKENS_PER_WORD * sonnet.input + outputTokens * sonnet.output) / 1_000_000
  const cited = Math.min(2 * passageWords * CHECKED_TOKENS_PER_WORD, lines * MOST_PASSAGE_TOKENS)
  const usd = write + checkCost(lines, cited)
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
