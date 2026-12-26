// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import { render, screen } from "@testing-library/react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"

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
describe("the X of a dialog", () => {
  it("can be pressed 14 px around it on a phone, and only there", () => {
    show({ className: "p-0" })
    const area = screen
      .getByRole("button", { name: "Close" })
      .className.split(" ")
      .filter((c) => c.includes("after:"))
    expect(area.sort()).toEqual(["max-md:after:-inset-3.5", "max-md:after:absolute", "max-md:after:content-['']"])
  })

  it("is not there when the dialog closes in another way", () => {
    show({ showCloseButton: false })
    expect(screen.getByRole("dialog")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull()
  })
})
