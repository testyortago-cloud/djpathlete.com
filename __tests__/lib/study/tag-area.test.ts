// @vitest-environment node
import { it, expect } from "vitest"
import { estimateArea } from "@/lib/study/tag-area"

const passage = "word ".repeat(150).trim()

it("costs nothing worth saying when nothing is read, and more with every passage", () => {
  expect(estimateArea([])).toEqual({ usd: 0, label: "less than $0.01" })
  const [some, twice] = [100, 200].map((n) => estimateArea(Array(n).fill(passage)).usd)
  expect(twice).toBeCloseTo(some * 2, 10)
})

// Measured on 27 December 2026: 227 passages of the dev library cost $0.0085 (scripts/study-measure-areas.ts).
it("is not less than it really cost, and not more than twice that", () => {
  const { usd } = estimateArea(Array(227).fill(passage))
  expect(usd).toBeGreaterThanOrEqual(0.0085)
  expect(usd).toBeLessThan(0.017)
})
