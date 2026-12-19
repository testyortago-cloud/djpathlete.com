import { describe, it, expect } from "vitest"
import {
  checkCost,
  costLabel,
  costsMore,
  estimateGenerationCost,
  MOST_ANSWER_LINES,
  MOST_PASSAGE_TOKENS,
  MOST_QUESTION_PASSAGES,
  outlineCost,
  PRICES_PER_MILLION,
  QUESTION_USD,
  questionCost,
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

describe("what one question is said to cost", () => {
  it("matches a worked example: the longest passages there can be, and every line of two courses", () => {
    // Writing:  24 passages x 1,100 + 2,000 = 28,400 tokens x $2/M, and 3,000 written x $10/M   = 0.0868
    // Checking 8 lines, each with 2 passages, 17,600 tokens in all:
    //   all together:      (17,600 +  8 x 250) x $2/M +  8 x 40 x $10/M                         = 0.0424
    //   course by course:  (17,600 + 16 x 250) x $2/M + 16 x 40 x $10/M                         = 0.0496
    expect(questionCost(24, 8)).toBeCloseTo(0.1788, 10)
  })

  it("is worked out from the limits that the question is held to, and moves with them", () => {
    expect(QUESTION_USD).toBe(questionCost(MOST_QUESTION_PASSAGES, MOST_ANSWER_LINES))
    expect(questionCost(25, 8)).toBeCloseTo(questionCost(24, 8) + 0.0022, 10)
    expect(questionCost(24, 9)).toBeGreaterThan(questionCost(24, 8) + 0.01)
  })

  it("is above the dearest real one", () => {
    // 19 December 2026.
    expect(QUESTION_USD).toBeGreaterThan(0.024008)
  })
})

describe("what the outline of a post is said to cost", () => {
  it("matches a worked example: the most passages there can be, at their longest, read twice", () => {
    // One try: 24 passages x 1,100 + 1,200 = 27,600 tokens x $0.1/M, and 1,000 written x $0.5/M = 0.00326
    expect(outlineCost(24)).toBeCloseTo(0.00652, 10)
    expect(outlineCost(25)).toBeCloseTo(outlineCost(24) + 0.00022, 10)
  })

  it("is under a cent, in the words the page shows", () => {
    expect(costLabel(outlineCost(MOST_QUESTION_PASSAGES))).toBe("less than $0.01")
  })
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
