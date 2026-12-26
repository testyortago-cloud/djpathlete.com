// @vitest-environment jsdom
import { describe, it, expect } from "vitest"
import { render, screen } from "@testing-library/react"
import { DataTableBadge } from "@/components/ui/data-table"

// jsdom paints nothing, so the contrast itself is measured in the plan (docs/superpowers/plans/2026-12-26-study-ux-round2.md):
// the brand green and orange as they are were 3.99:1 and 2.39:1 on their own tint, under the 4.5:1 that text this size needs.
describe("DataTableBadge text is dark enough to read on its tint (X2, T2)", () => {
  it.each([
    ["success", "text-[color:color-mix(in_oklch,var(--success),black_15%)]", "text-success"],
    ["warning", "text-[color:color-mix(in_oklch,var(--accent),black_30%)]", "text-accent"],
  ] as const)("%s text is the brand colour darkened, not the brand colour", (tone, dark, light) => {
    render(<DataTableBadge tone={tone}>Ready</DataTableBadge>)
    const classes = screen.getByText("Ready").className.split(" ")
    expect(classes).toContain(dark)
    expect(classes).not.toContain(light)
  })

  it("keeps the other tones as they were", () => {
    render(<DataTableBadge tone="info">Info</DataTableBadge>)
    expect(screen.getByText("Info").className).toContain("bg-primary/10 text-primary")
  })
})
