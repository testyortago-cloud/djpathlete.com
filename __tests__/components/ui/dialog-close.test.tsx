// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import { TourButton } from "@/components/admin/TourButton"
import { CommandDialog, CommandInput } from "@/components/ui/command"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet"

const show = (props: { className?: string; showCloseButton?: boolean } = {}) =>
  render(
    <Dialog open>
      <DialogContent {...props}>
        <DialogTitle>Open</DialogTitle>
        <DialogDescription>Something to fill in.</DialogDescription>
      </DialogContent>
    </Dialog>,
  )

// X3. The X is 16 px. The area around it is drawn by `after`: 14 px more on every side is 44. jsdom has no layout, so
// the size itself is measured in the app (screenshots/study-ux-round3/capture.mjs).
const pressArea = () =>
  screen
    .getByRole("button", { name: "Close" })
    .className.split(" ")
    .filter((c) => c.includes("after:"))
    .sort()
const PX_14 = ["max-md:after:-inset-3.5", "max-md:after:absolute", "max-md:after:content-['']"]

describe("the X of a dialog", () => {
  it("can be pressed 14 px around it on a phone, and only there", () => {
    show({ className: "p-0" })
    expect(pressArea()).toEqual(PX_14)
  })

  it("is not there when the dialog closes in another way", () => {
    show({ showCloseButton: false })
    expect(screen.getByRole("dialog")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull()
  })

  // A long title pushes the help button to the edge of the box, under the X's area: a press for help closed the box.
  it("leaves the help button beside a title alone: that keeps 32 px of the edge free on a phone", () => {
    render(<TourButton onClick={() => {}} />)
    expect(screen.getByRole("button", { name: "Field guide" }).className.split(" ")).toContain("max-md:mr-8")
  })
})

it("the X of a side panel can be pressed as far around it as that of a dialog", () => {
  render(
    <Sheet open>
      <SheetContent>
        <SheetTitle>Open</SheetTitle>
        <SheetDescription>Something to choose.</SheetDescription>
      </SheetContent>
    </Sheet>,
  )
  expect(pressArea()).toEqual(PX_14)
})

// The X lies over the end of the search box: 46 px of it with the area around it.
describe("the box of a search", () => {
  // cmdk asks for both, and jsdom has neither.
  beforeAll(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }) // prettier-ignore
    Element.prototype.scrollIntoView = vi.fn()
  })
  const endsBefore = (showCloseButton?: boolean) => {
    render(
      <CommandDialog open showCloseButton={showCloseButton}>
        <CommandInput placeholder="Search" />
      </CommandDialog>,
    )
    const all = screen.getByPlaceholderText("Search").closest("[data-slot=command]")!
    return all.className.split(" ").includes("**:data-[slot=command-input-wrapper]:pr-12")
  }

  it("ends before the X", () => expect(endsBefore()).toBe(true))
  it("goes on to the edge when there is no X", () => expect(endsBefore(false)).toBe(false))
})
