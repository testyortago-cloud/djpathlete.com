import { describe, it, expect } from "vitest"
import { costLabel, costsMore, estimateGenerationCost, PRICES_PER_MILLION } from "@/lib/study/estimate"
import { HAIKU_PRICE, SONNET_PRICE } from "@/functions/src/study/ask-model"

describe("estimateGenerationCost", () => {
  it("matches a worked example, support check included", () => {
    // 10,000 words = 13,500 tokens, and 3,000 tokens written.
    // Writing:  13,500 x $2/M = 0.027     + 3,000 x $10/M = 0.030       = 0.057
    // Checking: 30,000 x $0.10/M = 0.003  + 750 x $0.50/M = 0.000375    = 0.003375
    const { usd, label } = estimateGenerationCost({ passageWords: 10_000, outputTokens: 3_000 })
    expect(usd).toBeCloseTo(0.060375, 10)
    expect(label).toBe("about $0.07")
  })

  it("says less than a cent for a tiny write-up", () => {
    expect(estimateGenerationCost({ passageWords: 100, outputTokens: 100 }).label).toBe("less than $0.01")
  })
})

describe("costLabel", () => {
  it.each([
    [0.0099, "less than $0.01"],
    [0.01, "about $0.01"],
    [0.0201, "about $0.03"],
    [0.03, "about $0.03"],
    // 0.07 * 100 is a hair over 7 in floating point; it must not become 8 cents.
    [0.07, "about $0.07"],
    [1.291, "about $1.30"],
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
