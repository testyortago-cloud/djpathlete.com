// @vitest-environment jsdom
import { it, expect } from "vitest"
import { render, screen, within } from "@testing-library/react"
import { StudySwitch } from "@/components/admin/study/StudySwitch"

const links = () => within(screen.getByRole("navigation", { name: "Study" })).getAllByRole("link")

it.each(["Courses", "Topics", "Ask", "Gaps"] as const)("has four pages, and marks only the open one: %s", (open) => {
  render(
    <StudySwitch open={open} openGaps={0}>
      About it.
    </StudySwitch>,
  )
  expect(links().map((l) => [l.textContent, l.getAttribute("href")])).toEqual([
    ["Courses", "/admin/study"],
    ["Topics", "/admin/study/topics"],
    ["Ask", "/admin/study/ask"],
    ["Gaps", "/admin/study/gaps"],
  ])
  expect(screen.getByRole("link", { current: "page" }).textContent).toBe(open)
})

it.each(["Ask", "Gaps"] as const)("shows how many gaps are open, on the Gaps tab only: %s is open", (open) => {
  render(
    <StudySwitch open={open} openGaps={3}>
      About it.
    </StudySwitch>,
  )
  expect(links().map((l) => l.textContent)).toEqual(["Courses", "Topics", "Ask", "Gaps3"])
  // What a screen reader says.
  expect(screen.getByRole("link", { name: "Gaps, 3 to study" })).toBeTruthy()
})

it("shows no number when none is open", () => {
  render(
    <StudySwitch open="Ask" openGaps={0}>
      About it.
    </StudySwitch>,
  )
  expect(screen.getByRole("link", { name: "Gaps" }).textContent).toBe("Gaps")
})
