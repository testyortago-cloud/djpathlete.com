import { describe, it, expect } from "vitest"
import { validateLines, type CitedLine } from "../study/citations.js"

const BUSINESS = new Set(["a", "b", "c", "d"])
const GIVEN = new Set(["a", "b", "c"])
const run = (...lines: CitedLine[]) => validateLines(lines, GIVEN, BUSINESS)
const reasons = (...lines: CitedLine[]) => run(...lines).dropped.map((d) => d.reason)

describe("validateLines", () => {
  it("drops a line that cites nothing as no_source", () => {
    const line = { text: "A line.", cites: [] }
    expect(run(line)).toEqual({ kept: [], dropped: [{ line, reason: "no_source" }] })
  })

  it("drops a line with blank text as empty", () => {
    expect(reasons({ text: " \n ", cites: ["a"] })).toEqual(["empty"])
  })

  it("drops an id from outside the business as other_business", () => {
    expect(reasons({ text: "A line.", cites: ["z"] })).toEqual(["other_business"])
  })

  it("drops an id of the business that this call was not given as unknown_source", () => {
    expect(reasons({ text: "A line.", cites: ["d"] })).toEqual(["unknown_source"])
  })

  it("says other_business when a line has both faults, whichever comes first", () => {
    expect(reasons({ text: "A line.", cites: ["d", "z"] }, { text: "A line.", cites: ["z", "d"] })).toEqual([
      "other_business",
      "other_business",
    ])
  })

  it("says other_business even when the id was wrongly handed to the call", () => {
    expect(validateLines([{ text: "A line.", cites: ["z"] }], new Set(["z"]), BUSINESS).dropped[0].reason).toBe(
      "other_business",
    )
  })

  it("drops the whole line for one bad id among good ones, and reports the line as it was", () => {
    const line = { text: "A line.", cites: ["a", "d", "b"] }
    expect(run(line)).toEqual({ kept: [], dropped: [{ line, reason: "unknown_source" }] })
  })

  it("collapses a repeated id", () => {
    expect(run({ text: "A line.", cites: ["b", "a", "b"] }).kept).toEqual([{ text: "A line.", cites: ["b", "a"] }])
  })

  it("keeps the order of the lines it keeps", () => {
    const out = run(
      { text: "one", cites: ["c"] },
      { text: "two", cites: [] },
      { text: "three", cites: ["a"] },
      { text: "four", cites: ["b"] },
    )
    expect(out.kept.map((l) => l.text)).toEqual(["one", "three", "four"])
  })
})
