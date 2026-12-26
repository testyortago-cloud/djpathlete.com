// @vitest-environment jsdom
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, it, expect } from "vitest"
import { render, screen } from "@testing-library/react"
import StudyLayout from "@/app/(admin)/admin/study/layout"

const sources = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => join(dir, f))

// jsdom lays nothing out: that the Messages button lies over nothing was looked at in the browser.
describe("the room under every Study page", () => {
  // At lg and up the button is still there (bottom-4), over the last row's buttons: the audit's X1 was on a laptop.
  it("is there at every width, where the Messages button lies over the last row, and not on paper", () => {
    render(<StudyLayout>The page</StudyLayout>)
    expect(screen.getByText("The page").className.split(" ").sort()).toEqual(["pb-24", "print:pb-0"])
  })

  it("is there once: no page adds its own", () => {
    const own = [...sources("app/(admin)/admin/study"), ...sources("components/admin/study")].filter((f) =>
      readFileSync(f, "utf8").includes("pb-24"),
    )
    expect(own).toEqual(["app/(admin)/admin/study/layout.tsx"])
  })
})
