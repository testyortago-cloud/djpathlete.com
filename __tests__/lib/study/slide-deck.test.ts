// @vitest-environment node
import { describe, it, expect } from "vitest"
import type { StudyOutput, StudySource } from "@/lib/db/study-outputs"
import { toOverviewView, type OverviewSource } from "@/lib/study/overview-view"
import { toSlideDeck } from "@/lib/study/slide-deck"

const page = (n: number, picture = true): OverviewSource => ({
  label: `a.pdf, page ${n}`,
  href: `/f1?page=${n}`,
  pictureUrl: picture ? `/p${n}/picture` : null,
})
const gone: OverviewSource = { label: "Source removed", href: null, pictureUrl: null }
const point = (text: string, ...sources: OverviewSource[]) => ({ text, sources })
type Point = ReturnType<typeof point>
const module = (title: string, ...sections: Point[][]) => ({
  id: title,
  title,
  sections: sections.map((lines, i) => ({ key: `s${i}`, lines })),
})
const deck = (...modules: ReturnType<typeof module>[]) => toSlideDeck({ modules })

describe("toSlideDeck", () => {
  it("a title, then each picture once in the order first cited, with all its points, whatever section they are in", () => {
    const slides = deck(
      module("One", [point("A", page(7)), point("B", page(2))], [point("C", page(7)), point("D", page(1))]),
      module("Two", [point("E", page(3))]),
    )
    expect(slides).toEqual([
      { kind: "title", module: "One", slides: 3 },
      { kind: "picture", module: "One", pictureUrl: "/p7/picture", sources: [page(7)], points: ["A", "C"] },
      { kind: "picture", module: "One", pictureUrl: "/p2/picture", sources: [page(2)], points: ["B"] },
      { kind: "picture", module: "One", pictureUrl: "/p1/picture", sources: [page(1)], points: ["D"] },
      { kind: "title", module: "Two", slides: 1 },
      { kind: "picture", module: "Two", pictureUrl: "/p3/picture", sources: [page(3)], points: ["E"] },
    ])
  })

  it("a point goes with its first picture, past a removed source and one with no picture", () => {
    const slides = deck(module("One", [point("A", gone, page(1, false), page(2), page(3))]))
    expect(slides.slice(1)).toEqual([
      { kind: "picture", module: "One", pictureUrl: "/p2/picture", sources: [page(2)], points: ["A"] },
    ])
  })

  it("one video picture behind two moments is one slide that names both", () => {
    const at = (time: string) => ({ label: `Lesson, ${time}`, href: `/v?t=${time}`, pictureUrl: "/v/picture" })
    const slides = deck(module("One", [point("A", at("0:01")), point("B", at("0:09")), point("C", at("0:01"))]))
    expect(slides.slice(1)).toEqual([
      {
        kind: "picture",
        module: "One",
        pictureUrl: "/v/picture",
        sources: [at("0:01"), at("0:09")],
        points: ["A", "B", "C"],
      },
    ])
  })

  it("points with no picture come last, five to a slide, with their sources, and none is lost", () => {
    const words = Array.from({ length: 11 }, (_, i) => point(`W${i}`, i === 0 ? gone : page(i, false)))
    const slides = deck(module("One", [...words.slice(0, 6), point("A", page(1)), ...words.slice(6)]))
    expect(slides.map((s) => s.kind)).toEqual(["title", "picture", "words", "words", "words"])
    expect(slides[0]).toMatchObject({ slides: 4 })
    const shown = slides.flatMap((s) => (s.kind === "words" ? [s.points] : []))
    expect(shown.map((p) => p.length)).toEqual([5, 5, 1])
    expect(shown.flat()).toEqual(words)
  })

  it("a course with no pictures at all is titles and words", () => {
    expect(deck(module("One", [point("A", page(1, false))]), module("Two", [point("B", gone)]))).toEqual([
      { kind: "title", module: "One", slides: 1 },
      { kind: "words", module: "One", points: [point("A", page(1, false))] },
      { kind: "title", module: "Two", slides: 1 },
      { kind: "words", module: "Two", points: [point("B", gone)] },
    ])
  })

  it("a module with no points has no slides, not even a title", () => {
    expect(deck(module("Empty"), module("One", [point("A", page(1))])).map((s) => s.module)).toEqual(["One", "One"])
    expect(deck(module("Empty"))).toEqual([])
  })
})

it("from the stored overview: two passages of one page are one slide, and the whole course is left out", () => {
  const line = (text: string, ...cites: string[]) => ({ text, cites })
  const source = (n: number): StudySource => ({
    courseId: "c1",
    fileId: "f1",
    fileName: "a.pdf",
    page: n,
    seconds: null,
    until: null,
    pictureOf: n === 4 ? "p1" : "p3",
  })
  const { finished } = toOverviewView(
    {
      course_id: "c1",
      status: "ready",
      updated_at: "2026-12-18T10:00:00Z",
      content: {
        modules: [
          {
            module_id: "m1",
            title: "One",
            source_hash: "h",
            dropped: 0,
            sections: [{ key: "key_ideas", lines: [line("A", "p1"), line("B", "p3"), line("C", "p2")] }],
          },
        ],
        course: { sections: [{ key: "key_ideas", lines: [line("WHOLE", "p1")] }], dropped: 0 },
        unread_files: 0,
      },
    } as unknown as StudyOutput,
    new Map([
      ["p1", source(4)],
      ["p2", source(4)],
      ["p3", source(5)],
    ]),
    "Knee rehab",
  )
  const slides = toSlideDeck(finished!)
  expect(slides.map((s) => (s.kind === "picture" ? s.points : s.kind))).toEqual(["title", ["A", "C"], ["B"]])
  expect(JSON.stringify(slides)).not.toContain("WHOLE")
})
