// @vitest-environment node
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"

// functions/ cannot import lib/ (its rootDir is src), so the rules that turn a coach's edits into lessons exist
// twice. The generator applies one copy and Settings > AI Program Policy shows the other. If they drift, the page
// claims lessons the generator does not use, or hides ones it does.
describe("edit-lessons twin", () => {
  it("is the same file in lib/ and in functions/", () => {
    const root = process.cwd()
    const web = readFileSync(path.join(root, "lib/edit-lessons.ts"), "utf8")
    const fn = readFileSync(path.join(root, "functions/src/ai/edit-lessons.ts"), "utf8")
    expect(web.length).toBeGreaterThan(1000)
    expect(web).toBe(fn)
  })
})
