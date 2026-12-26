import { describe, expect, it } from "vitest"
import { costOfPages, reportLines, totalReadingCost } from "@/scripts/lib/study-reading-cost"

describe("costOfPages", () => {
  it("adds what reading cost to what cutting into passages cost", () => {
    expect(costOfPages({ costUsd: 0.0123, indexCostUsd: 0.0007 })).toBeCloseTo(0.013, 10)
  })

  it("counts a file read before passages existed at its reading cost alone", () => {
    expect(costOfPages({ costUsd: 0.004 })).toBe(0.004)
  })

  it("counts a Loom read from its transcript as free, not as missing", () => {
    expect(costOfPages({ costUsd: 0, indexCostUsd: 0 })).toBe(0)
  })

  it.each([null, undefined, "0.01", {}, { costUsd: "0.01" }, { costUsd: Number.NaN }, { costUsd: -1 }])(
    "has no figure for %j",
    (json) => expect(costOfPages(json)).toBeNull(),
  )

  it("ignores an index cost that is not a number instead of losing the reading cost", () => {
    expect(costOfPages({ costUsd: 0.002, indexCostUsd: "x" })).toBe(0.002)
  })
})

const COURSES = [
  { id: "c1", business_id: "b1", title: "Neck basics" },
  { id: "c2", business_id: "b1", title: "Empty course" },
  { id: "c3", business_id: "b2", title: "Their course" },
]
const FILES = [
  { id: "f1", course_id: "c1", original_name: "neck.pdf", status: "ready" },
  { id: "f2", course_id: "c1", original_name: "intro (Loom)", status: "uploaded" },
  { id: "f3", course_id: "c3", original_name: "hips.pdf", status: "ready" },
]

describe("totalReadingCost", () => {
  const summary = totalReadingCost(
    COURSES,
    FILES,
    new Map([
      ["f1", 0.02],
      ["f2", null],
      ["f3", 0.5],
    ]),
  )

  it("totals each course from its own files only, and every course, even an empty one", () => {
    expect(summary.courses.map((c) => [c.title, c.usd])).toEqual([
      ["Neck basics", 0.02],
      ["Empty course", 0],
      ["Their course", 0.5],
    ])
  })

  it("keeps each course with its own business", () => {
    expect(summary.courses.map((c) => c.businessId)).toEqual(["b1", "b1", "b2"])
  })

  it("lists each file with its figure, and null where there is none", () => {
    expect(summary.courses[0].files).toEqual([
      { name: "neck.pdf", status: "ready", usd: 0.02 },
      { name: "intro (Loom)", status: "uploaded", usd: null },
    ])
  })

  it("adds every figure for the total and counts the files with none", () => {
    expect(summary.totalUsd).toBeCloseTo(0.52, 10)
    expect(summary.withoutFigure).toBe(1)
  })

  it("treats a file missing from the costs as having no figure", () => {
    expect(totalReadingCost(COURSES, FILES, new Map()).withoutFigure).toBe(3)
  })
})

describe("reportLines", () => {
  const lines = reportLines(
    totalReadingCost(
      COURSES.slice(0, 1),
      FILES.slice(0, 2),
      new Map([
        ["f1", 0.0213],
        ["f2", null],
      ]),
    ),
  )

  it("prints a course, its files, and a total, in dollars to four places", () => {
    expect(lines).toEqual([
      "Business b1",
      "  Neck basics  $0.0213",
      "    neck.pdf  $0.0213",
      "    intro (Loom)  no figure (uploaded)",
      "",
      "Total  $0.0213 across 2 files, 1 with no figure",
      "Counts each file's latest reading only. A re-read replaces the figure, and a failed attempt leaves none.",
    ])
  })
})
