// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ComponentProps } from "react"
import { toast } from "sonner"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet"
import { Toaster } from "@/components/ui/sonner"

type Own = Pick<ComponentProps<typeof DialogContent>, "onInteractOutside" | "onPointerDownOutside">
type Root = { open: boolean; onOpenChange: (open: boolean) => void; modal?: boolean }
const KINDS = [
  [
    "dialog",
    (root: Root, own: Own) => (
      <Dialog {...root}>
        <DialogContent {...own}>
          <DialogTitle>Open</DialogTitle>
          <DialogDescription>Something to fill in.</DialogDescription>
        </DialogContent>
      </Dialog>
    ),
  ],
  [
    "sheet",
    (root: Root, own: Own) => (
      <Sheet {...root}>
        <SheetContent {...own}>
          <SheetTitle>Open</SheetTitle>
          <SheetDescription>Something to fill in.</SheetDescription>
        </SheetContent>
      </Sheet>
    ),
  ],
] as const

const onOpenChange = vi.fn<(open: boolean) => void>()
const undo = vi.fn()

// Sonner asks for both, and jsdom has neither.
beforeEach(() => {
  Element.prototype.setPointerCapture = vi.fn()
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {} }))
})
afterEach(() => {
  toast.dismiss()
  vi.clearAllMocks()
})

describe.each(KINDS)("a %s with a message on the page", (kind, draw) => {
  async function show(own: Own = {}, modal?: boolean) {
    render(
      <>
        {draw({ open: true, onOpenChange, modal }, own)}
        <Toaster />
      </>,
    )
    act(() => void toast("Saved", { action: { label: "Undo", onClick: undo } }))
    await screen.findByText("Saved")
    // Radix starts to listen a moment after it opens.
    await act(() => new Promise((done) => setTimeout(done, 10)))
  }
  const beside = () => document.querySelector(`[data-slot=${kind}-overlay]`)!
  // user-event refuses a press on what does not take the mouse, as a browser does: there it goes to what lies below.
  const press = (on: Element, how: string) => userEvent.setup().pointer({ keys: `[${how}]`, target: on })

  it.each(["MouseLeft", "TouchA"])("stays open when the message is pressed, and the message is (%s)", async (how) => {
    await show()
    await press(screen.getByText("Saved"), how)
    expect(onOpenChange).not.toHaveBeenCalled()
    await press(screen.getByText("Undo"), how)
    expect(undo).toHaveBeenCalledTimes(1)
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it.each(["MouseLeft", "TouchA"])("closes when he presses beside it (%s)", async (how) => {
    await show()
    await press(beside(), how)
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
  })

  it("stays open when the keyboard goes to the message, also without the dark part", async () => {
    await show({}, false)
    act(() => screen.getByText("Undo").focus())
    expect(document.activeElement).toBe(screen.getByText("Undo"))
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it.each(["onPointerDownOutside", "onInteractOutside"] as const)(
    "still asks its own %s, which may keep it open",
    async (name) => {
      const own = vi.fn((e: Event) => e.preventDefault())
      await show({ [name]: own })
      await press(beside(), "MouseLeft")
      expect(own).toHaveBeenCalledTimes(1)
      expect(onOpenChange).not.toHaveBeenCalled()
      own.mockClear()
      await press(screen.getByText("Saved"), "MouseLeft")
      expect(own).toHaveBeenCalled()
    },
  )
})
