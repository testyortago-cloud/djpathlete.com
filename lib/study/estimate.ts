// lib/study/estimate.ts — what a Study write-up will cost, shown before anything is generated.

/** Measured on slides, which are full of numbers, signs and short lines. Prose has about 1.35, so it is set high for that. */
export const TOKENS_PER_WORD = 2.7

/**
 * OpenRouter list prices in US dollars per million tokens, read 2026-12-18 (anthropic/claude-sonnet-5.5 writes
 * and checks, anthropic/claude-haiku-5.5 has the small jobs). functions/src/study/ask-model.ts holds the same figures;
 * a test compares them.
 */
export const PRICES_PER_MILLION = {
  sonnet: { input: 2, output: 10 },
  haiku: { input: 0.1, output: 0.5 },
}

/** 400 words (MAX_PASSAGE_WORDS in functions/src/study/chunk.ts) at the rate above. On real write-ups a line cited 100 to 710. */
export const MOST_PASSAGE_TOKENS = 1_100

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
 * One part of a write-up, in dollars. Sonnet reads its `words` once and writes `outputTokens`, which must include its
 * thinking as well as the lines. Then each of at most `lines` lines is checked beside what it cites, counted as the
 * part's `longest` passage, in words. Once is enough: on real write-ups a line cites 1.0 to 1.07 passages.
 */
export const estimateGenerationCost = ({
  words,
  longest,
  outputTokens,
  lines,
}: {
  words: number
  longest: number
  outputTokens: number
  lines: number
}) =>
  (words * TOKENS_PER_WORD * PRICES_PER_MILLION.sonnet.input + outputTokens * PRICES_PER_MILLION.sonnet.output) /
    1_000_000 +
  checkCost(lines, lines * longest * TOKENS_PER_WORD)

/** Rounded up to the cent, never down. "Up to": every cost is set high. "About": see checkCost for what is not counted. */
export function costLabel(usd: number): string {
  if (usd < 0.01) return "less than $0.01"
  // The tiny step back keeps an exact amount exact: 0.07 * 100 is 7.000000000000001 in floating point.
  return `up to about $${(Math.ceil(usd * 100 - 1e-9) / 100).toFixed(2)}`
}

/** The most passages a question is answered from. Here and not in lib/study/ask.ts, which keeps to it, because the page shows the cost. */
export const MOST_QUESTION_PASSAGES = 24
/** The writer is asked for no more lines than this. Nothing holds it to that; the most it has written is 6. */
export const MOST_ANSWER_LINES = 8

/**
 * What a question with a lot to read costs, in dollars. Sonnet reads the passages with its instructions and the
 * question, for which 2,000 tokens are allowed, and writes 3,000 with its thinking: worked out from their cost, the real
 * ones (18 and 19 December 2026) wrote at most 1,500. Then every line is checked, each counted as citing two courses at
 * the longest passage: once with both, and once for each course by itself. A second try is not in it: see checkCost.
 *
 * Two courses a line is only what is counted. Nothing holds the writer to it: 8 lines of 8 different pairs, from 16
 * courses, would cost $0.195, and 8 lines of three courses each $0.247. The real ones cost at most $0.025, and the label
 * says "about".
 */
export const questionCost = (passages: number, lines: number) => {
  const { input, output } = PRICES_PER_MILLION.sonnet
  const cited = 2 * lines * MOST_PASSAGE_TOKENS
  return (
    ((passages * MOST_PASSAGE_TOKENS + 2_000) * input + 3_000 * output) / 1_000_000 +
    checkCost(lines, cited) +
    checkCost(2 * lines, cited)
  )
}

/** Shown before every question, whatever it is. */
export const QUESTION_USD = questionCost(MOST_QUESTION_PASSAGES, MOST_ANSWER_LINES)

/** The longest answer an outline may have. It is all paid for when the model does not stop by itself. */
export const OUTLINE_ANSWER_TOKENS = 1_000

/**
 * The most that the outline of a post can cost, in dollars: two tries, each of which reads every passage at its longest,
 * with 1,200 tokens allowed for its instructions and the question, and writes as much as it may.
 */
export const outlineCost = (passages: number) => {
  const { input, output } = PRICES_PER_MILLION.haiku
  return (2 * ((passages * MOST_PASSAGE_TOKENS + 1_200) * input + OUTLINE_ANSWER_TOKENS * output)) / 1_000_000
}

export const COST_CHANGED = "The cost has changed. Please check it again."

/** A cent dearer, or more, than the cost that was shown and accepted: the run must not start. */
export const costsMore = (estimate: { usd: number }, shownUsd: number) =>
  // The tiny step keeps floating point from hiding an exact cent.
  estimate.usd - shownUsd >= 0.01 - 1e-9
