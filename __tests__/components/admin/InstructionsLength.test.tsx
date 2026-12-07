// @vitest-environment jsdom
import { describe, it, expect } from "vitest"
import { render, screen } from "@testing-library/react"
import { readFileSync } from "node:fs"
import { execSync } from "node:child_process"
import { InstructionsLength } from "@/components/admin/InstructionsLength"
import { MAX_COACH_INSTRUCTIONS } from "@/lib/validators/ai-generation"

describe("InstructionsLength", () => {
  it("shows the count against the limit", () => {
    render(<InstructionsLength text={"x".repeat(1561)} />)
    expect(screen.getByText(/1,561 \/ 4,000 characters/)).toBeTruthy()
    expect(screen.queryByText(/too long/)).toBeNull()
  })

  it("says so plainly once the text is over the limit", () => {
    render(<InstructionsLength text={"x".repeat(MAX_COACH_INSTRUCTIONS + 1)} />)
    expect(screen.getByText(/too long to generate/)).toBeTruthy()
  })
})

// Regression (2026-12-07): the Templates button appends to the instructions box past the textarea's maxLength, so
// an over-long text was invisible until the server refused the whole generation as "Invalid request data". Every
// dialog that offers templates must show the count AND keep Generate disabled while the text is over the limit.
describe("every dialog with a Templates button guards the instructions length", () => {
  const files = execSync("git grep -l '<TemplateSelector' -- components app", { encoding: "utf8" }).trim().split("\n")

  it("finds the dialogs (a sweep that matches nothing proves nothing)", () => {
    expect(files.length).toBeGreaterThanOrEqual(4)
  })

  it.each(files)("%s", (file) => {
    const src = readFileSync(file, "utf8")
    expect(src).toContain("<InstructionsLength")
    expect(src).toMatch(/disabled=\{[^}]*\.length > MAX_COACH_INSTRUCTIONS/)
    expect(src).not.toMatch(/maxLength=\{\d+\}/)
  })
})
