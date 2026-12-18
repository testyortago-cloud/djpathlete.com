import { describe, it, expect } from "vitest"
import {
  checkCost,
  costLabel,
  costsMore,
  estimateGenerationCost,
  MOST_PASSAGE_TOKENS,
  PRICES_PER_MILLION,
  TOKENS_PER_WORD,
} from "@/lib/study/estimate"
import { HAIKU_PRICE, SONNET_PRICE } from "@/functions/src/study/ask-model"
import { MAX_PASSAGE_WORDS } from "@/functions/src/study/chunk"

describe("estimateGenerationCost", () => {
  it("matches a worked example, support check included", () => {
    // 10,000 words = 27,000 tokens, and 3,000 tokens written.
    // Writing:  27,000 x $2/M = 0.054     + 3,000 x $10/M = 0.030       = 0.084
    // Checking 60 lines, each with the longest passage, 400 words = 1,080 tokens:
    //           60 x (1,330 x $2/M + 40 x $10/M)                        = 0.1836
    expect(estimateGenerationCost({ words: 10_000, longest: 400, outputTokens: 3_000, lines: 60 })).toBeCloseTo(
      0.2676,
      10,
    )
  })
})

it("the check is never shown under what it cost on the real model", () => {
  // 18 December 2026, 86 calls: 428 lines with 311,254 characters of passages for $0.51375. A token was 2.5 of those.
  expect(checkCost(428, 311_254 / 2.5)).toBeGreaterThan(0.51375 * 1.1)
})

it("allows for the longest passage there can be", () => {
  expect(MOST_PASSAGE_TOKENS).toBeGreaterThanOrEqual(MAX_PASSAGE_WORDS * TOKENS_PER_WORD)
})

describe("costLabel", () => {
  it.each([
    [0.0099, "less than $0.01"],
    [0.01, "up to about $0.01"],
    [0.0201, "up to about $0.03"],
    [0.03, "up to about $0.03"],
    // 0.07 * 100 is a hair over 7 in floating point; it must not become 8 cents.
    [0.07, "up to about $0.07"],
    [1.291, "up to about $1.30"],
  ])("%s is %s", (usd, label) => {
    expect(costLabel(usd)).toBe(label)
  })
})

it.each([
  [0.3, 0.3, false],
  [0.3, 0.291, false],
  [0.3, 0.5, false],
  [0.3, 0.29, true], // exactly a cent; 0.3 - 0.29 is a hair over it in floating point, 0.07 - 0.06 a hair under
  [0.07, 0.06, true],
])("%s is dearer than the %s shown: %s", (usd, shown, dearer) => {
  expect(costsMore({ usd }, shown)).toBe(dearer)
})

it("uses the same prices as the functions code that records the real cost", () => {
  for (const [ours, theirs] of [
    [PRICES_PER_MILLION.sonnet, SONNET_PRICE],
    [PRICES_PER_MILLION.haiku, HAIKU_PRICE],
  ]) {
    expect(ours.input / 1_000_000).toBeCloseTo(theirs.input, 12)
    expect(ours.output / 1_000_000).toBeCloseTo(theirs.output, 12)
  }
})
