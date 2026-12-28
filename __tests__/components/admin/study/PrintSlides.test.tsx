// @vitest-environment jsdom
// What fits on a page needs a real browser: see the report of P4.3. Here, when the print box opens.
import { it, expect, vi, beforeEach } from "vitest"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { PrintSlides } from "@/components/admin/study/PrintSlides"
import type { Slide } from "@/lib/study/slide-deck"

const picture = (n: number): Slide => ({
  kind: "picture",
  module: "Module 1",
  pictureUrl: `/p${n}/picture`,
  sources: [{ label: `a.pdf, page ${n}`, href: "/f", pictureUrl: `/p${n}/picture` }],
  points: [`Point ${n}.`],
})
const slides: Slide[] = [{ kind: "title", module: "Module 1", slides: 2 }, picture(1), picture(2)]
const img = (n: number) => document.querySelector(`img[src="/p${n}/picture"]`)!
const print = vi.fn()
const settle = () => act(async () => {})

beforeEach(() => {
  print.mockReset()
  vi.stubGlobal("print", print)
  // jsdom loads no pictures and calls them all complete.
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false)
})

it("opens the print box once, after the last picture is in, and a failed one leaves its points", async () => {
  render(<PrintSlides slides={slides} />)
  await settle()
  fireEvent.load(img(1))
  await settle()
  expect(print).not.toHaveBeenCalled()
  let onPaper = ""
  print.mockImplementation(() => (onPaper = document.querySelector(".print-document")!.innerHTML))
  fireEvent.error(img(2))
  await settle()
  expect(print).toHaveBeenCalledOnce()
  expect(onPaper).toContain("/p1/picture")
  expect(onPaper).not.toContain("/p2/picture")
  expect(onPaper).toContain("Point 2.")
})

it("the button works without waiting", async () => {
  render(<PrintSlides slides={slides} />)
  // By its words: jsdom cannot work out roles on a page with an @page rule.
  fireEvent.click(screen.getByText("Print or save as PDF"))
  expect(print).toHaveBeenCalledOnce()
  await settle()
})

// A course can have no modules, so the slide does not speak of one.
it("a slide of points with no picture is headed Key points", async () => {
  render(<PrintSlides slides={[{ kind: "words", module: "Knee rehab", points: [{ text: "A.", sources: [] }] }]} />)
  await settle()
  expect(document.querySelector("h2")!.textContent).toBe("Key points")
})

it("loads every picture at once, one section for each slide, landscape", async () => {
  render(<PrintSlides slides={slides} />)
  await settle()
  const pages = [...document.querySelector(".print-document")!.children]
  expect(pages.map((p) => p.getAttribute("aria-label"))).toEqual(["1 of 3", "2 of 3", "3 of 3"])
  expect([...document.querySelectorAll("img")].map((i) => i.getAttribute("loading"))).toEqual([null, null])
  expect(document.querySelector("style")!.textContent).toContain("size: landscape")
})
