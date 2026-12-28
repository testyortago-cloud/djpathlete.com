// @vitest-environment jsdom
// Through CourseOverview, so the arrow keys meet the real tab switch.
import { describe, it, expect, vi, afterEach } from "vitest"
import { act, fireEvent, render, screen, within } from "@testing-library/react"

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
const router = { refresh: vi.fn() }
vi.mock("next/navigation", () => ({ useRouter: () => router }))

import { CourseOverview } from "@/components/admin/study/CourseOverview"
import type { OverviewView } from "@/lib/study/overview-view"

const point = (n: number) => ({
  text: `Point ${n}.`,
  sources: [{ label: `a.pdf, page ${n}`, href: `/f?page=${n}`, pictureUrl: `/p${n}/picture` }],
})
/** A title slide, then one slide for each number. */
const view = (...pages: number[]): OverviewView => ({
  state: "ready",
  reason: null,
  finished: {
    madeOn: "18 Dec 2026",
    droppedLines: 0,
    unreadFiles: 0,
    course: [],
    modules: [{ id: "m1", title: "Module 1", sections: [{ key: "key_ideas", lines: pages.map(point) }] }],
  },
})
const page = (overview: OverviewView | null) => (
  <>
    <input aria-label="Notes" />
    <CourseOverview
      courseId="c1"
      courseTitle="Shoulder rehab"
      overview={overview}
      changes={[]}
      report={null}
      reportChanges={[]}
      audio={null}
      flags={{ overview: null, report: null, audio: null }}
      files={null}
      fileCount={3}
      filesNeedHim={false}
    />
  </>
)
/** As a mouse does it: Radix opens on mouse down, the browser focuses the tab, then comes the click. */
const openSlides = () => {
  const tab = screen.getByRole("tab", { name: "Slides" })
  fireEvent.mouseDown(tab, { button: 0 })
  act(() => tab.focus())
  fireEvent.click(tab)
}
const show = (overview: OverviewView | null) => {
  const out = render(page(overview))
  openSlides()
  return out
}
const deck = () => screen.getByRole("group", { name: "Slides" })
const place = () => within(deck()).getByRole("status").textContent
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
const key = (name: string, on: Element = document.activeElement!, more = {}) => {
  fireEvent.keyDown(on, { key: name, ...more })
  act(() => void vi.runAllTimers()) // Radix moves between tabs a tick later
}
const openTab = () => screen.getByRole("tab", { selected: true }).textContent

vi.useFakeTimers()
afterEach(() => {
  Reflect.deleteProperty(document, "fullscreenEnabled")
  // CourseOverview keeps the last open tab per course for the browser tab.
  sessionStorage.clear()
})

describe("the Slides tab", () => {
  it("with no overview: says to make it first, and its button opens the Overview tab", () => {
    show(null)
    expect(screen.getByRole("tabpanel").textContent).toContain("Make the overview first. The slides are made from it.")
    press("Open the overview")
    expect(openTab()).toBe("Overview")
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Overview" }))
  })

  it("with an overview that has no points: says so, and shows no buttons", () => {
    show(view())
    expect(screen.getByRole("tabpanel").textContent).toContain("there are no slides")
    expect(screen.queryByRole("button")).toBeNull()
  })

  it("one slide at a time: the title, then the picture, its point and its source", () => {
    show(view(1, 2))
    expect(place()).toBe("1 of 3")
    expect(screen.getByRole("heading", { name: "Module 1" })).toBeTruthy()
    expect(screen.getByText("2 slides")).toBeTruthy()
    expect(screen.queryByRole("listitem")).toBeNull()
    press("Next")
    expect(place()).toBe("2 of 3")
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Point 1."])
    expect(screen.getByRole("link", { name: "a.pdf, page 1" }).getAttribute("href")).toBe("/f?page=1")
    press("Previous")
    expect(place()).toBe("1 of 3")
  })

  // A course can have no modules, so the slide does not speak of one.
  it("a slide of points with no picture is headed Key points", () => {
    const made = view()
    made.finished!.modules[0].sections[0].lines = [{ text: "From a video.", sources: [] }]
    show(made)
    press("Next")
    expect(within(deck()).getByRole("heading").textContent).toBe("Key points")
    expect(within(deck()).getByRole("listitem").textContent).toBe("From a video.")
  })

  it("stops at both ends, and the arrow keys still work there", () => {
    show(view(1))
    const at = (name: string) => screen.getByRole("button", { name }).getAttribute("aria-disabled")
    expect([at("Previous"), at("Next")]).toEqual(["true", "false"])
    press("Previous")
    expect(place()).toBe("1 of 2")
    press("Next")
    press("Next")
    expect(place()).toBe("2 of 2")
    expect([at("Previous"), at("Next")]).toEqual(["false", "true"])
    key("ArrowLeft", screen.getByRole("button", { name: "Next" }))
    expect(place()).toBe("1 of 2")
  })

  it("loads the picture being shown and its neighbours, no others", () => {
    show(view(1, 2, 3, 4, 5))
    const loaded = () => [...document.querySelectorAll("img")].map((i) => i.getAttribute("src"))
    expect(loaded()).toEqual(["/p1/picture"])
    for (let i = 0; i < 3; i++) press("Next")
    expect(loaded()).toEqual(["/p2/picture", "/p3/picture", "/p4/picture"])
  })

  it("a picture that fails goes, and its points and source stay", () => {
    show(view(1, 2))
    press("Next")
    fireEvent.error(document.querySelector('img[src="/p1/picture"]')!)
    expect(document.querySelector('img[src="/p1/picture"]')).toBeNull()
    expect(screen.getByRole("listitem").textContent).toBe("Point 1.")
    expect(screen.getByRole("link", { name: "a.pdf, page 1" })).toBeTruthy()
  })

  it("a new overview with fewer slides shows its last one, and Previous works from there", () => {
    const { rerender } = show(view(1, 2, 3, 4))
    for (let i = 0; i < 4; i++) press("Next")
    expect(place()).toBe("5 of 5")
    rerender(page(view(7, 8)))
    expect(place()).toBe("3 of 3")
    expect(screen.getByRole("listitem").textContent).toBe("Point 8.")
    press("Previous")
    expect(place()).toBe("2 of 3")
  })

  it("Save as PDF opens the print page in a new tab", () => {
    show(view(1))
    const link = screen.getByRole("link", { name: "Save as PDF" })
    expect(link.getAttribute("href")).toBe("/admin/study/courses/c1/slides/print")
    expect(link.getAttribute("target")).toBe("_blank")
  })
})

describe("the arrow keys", () => {
  it("turn the slides as soon as the tab is pressed, and leave the switch alone", () => {
    show(view(1, 2))
    key("ArrowRight")
    key("ArrowRight")
    expect([place(), openTab()]).toEqual(["3 of 3", "Slides"])
    key("ArrowLeft")
    expect([place(), openTab()]).toEqual(["2 of 3", "Slides"])
  })

  it("on the switch itself, move the switch and not the slides", () => {
    show(view(1, 2))
    const tab = screen.getByRole("tab", { name: "Slides" })
    act(() => tab.focus())
    fireEvent.keyDown(tab, { key: "ArrowLeft" })
    expect(place()).toBe("1 of 3")
    act(() => void vi.runAllTimers())
    expect(openTab()).toBe("Listen")
  })

  it("turn the slides when the keyboard is nowhere in particular", () => {
    show(view(1, 2))
    key("ArrowRight", document.body)
    expect(place()).toBe("2 of 3")
  })

  it("do nothing while typing in a field, or with Alt or Command held", () => {
    show(view(1, 2))
    key("ArrowRight", screen.getByLabelText("Notes"))
    key("ArrowRight", deck(), { altKey: true })
    key("ArrowRight", deck(), { metaKey: true })
    expect(place()).toBe("1 of 3")
  })
})

describe("a swipe", () => {
  const swipe = (from: [number, number], to: [number, number], fingers = 1) => {
    const touch = ([clientX, clientY]: [number, number]) => ({ clientX, clientY })
    fireEvent.touchStart(deck(), { touches: Array(fingers).fill(touch(from)) })
    fireEvent.touchEnd(deck(), { changedTouches: [touch(to)] })
  }
  it("left is next and right is previous; a scroll, a tap and two fingers are not swipes", () => {
    show(view(1, 2))
    swipe([300, 100], [100, 120])
    expect(place()).toBe("2 of 3")
    swipe([300, 100], [220, 400])
    swipe([300, 100], [290, 100])
    swipe([300, 100], [100, 100], 2)
    expect(place()).toBe("2 of 3")
    swipe([100, 100], [300, 100])
    expect(place()).toBe("1 of 3")
  })
})

describe("Full screen", () => {
  it("has no button where the browser cannot do it", () => {
    show(view(1))
    expect(screen.queryByRole("button", { name: "Full screen" })).toBeNull()
  })

  it("asks for the deck, and follows the browser in and out (Escape is the browser's own)", () => {
    Object.defineProperty(document, "fullscreenEnabled", { value: true, configurable: true })
    show(view(1))
    const request = vi.fn(async () => {})
    deck().requestFullscreen = request
    press("Full screen")
    expect(request).toHaveBeenCalledOnce()
    const now = (element: Element | null) => {
      Object.defineProperty(document, "fullscreenElement", { value: element, configurable: true })
      fireEvent(document, new Event("fullscreenchange"))
    }
    now(deck())
    expect(screen.getByRole("button", { name: "Leave full screen" })).toBeTruthy()
    now(null)
    expect(screen.getByRole("button", { name: "Full screen" })).toBeTruthy()
  })
})
