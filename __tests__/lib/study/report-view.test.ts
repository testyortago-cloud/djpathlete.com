// @vitest-environment node
import { describe, it, expect } from "vitest"
import type { StudyOutput, StudySource } from "@/lib/db/study-outputs"
import { overviewChanges } from "@/lib/study/overview-changes"
import { groupPassages, type OverviewContent } from "@/lib/study/overview-plan"
import { citedIds } from "@/lib/study/overview-view"
import type { ReportContent } from "@/lib/study/report-plan"
import { shownLines, toParagraphs, toReportView } from "@/lib/study/report-view"

const line = (text: string, ...cites: string[]) => ({ text, cites })

describe("toParagraphs", () => {
  it("joins lines in a row that cite exactly the same passages, in any order", () => {
    const lines = [line("A.", "p1", "p2"), line("B.", "p2", "p1"), line("C.", "p1"), line("D.", "p3"), line("E.", "p3")]
    expect(toParagraphs(lines)).toEqual([line("A. B.", "p1", "p2"), line("C.", "p1"), line("D. E.", "p3")])
  })

  it("does not join the same passages when another line is between, and changes nothing it was given", () => {
    const lines = [line("A.", "p1"), line("B.", "p2"), line("C.", "p1"), line("D.", "p1")]
    const before = structuredClone(lines)
    expect(toParagraphs(lines).map((p) => p.text)).toEqual(["A.", "B.", "C. D."])
    expect(lines).toEqual(before)
  })

  it("of nothing is nothing", () => expect(toParagraphs([])).toEqual([]))
})

const chapter = (title: string, dropped: number, teaching: ReturnType<typeof line>[], tests: typeof teaching = []) => ({
  file_ids: [title],
  title,
  source_hash: title,
  dropped,
  sections: [
    { key: "teaching", lines: teaching },
    { key: "tests_and_exercises", lines: tests },
    { key: "rules_of_thumb", lines: [] },
  ],
})
const content: ReportContent = {
  modules: [
    {
      module_id: "m1",
      title: "Module 1",
      source_hash: "h1",
      chapters: [
        chapter("Neck", 1, [line("A.", "p1"), line("B.", "p1")], [line("T.", "p1"), line("U.", "p1")]),
        chapter("Empty", 4, []),
      ],
    },
    { module_id: null, title: "Other files", source_hash: "h2", chapters: [chapter("Gone", 0, [line("C.", "p9")])] },
  ],
  unread_files: 2,
}
const output = {
  course_id: "c1",
  status: "ready",
  content,
  error: null,
  generated_at: "2026-12-18T10:00:00Z",
  updated_at: "2026-12-18T10:00:00Z",
} as StudyOutput<"report">
const sources = new Map<string, StudySource>([
  ["p1", { courseId: "c1", fileId: "f1", fileName: "Neck.pdf", page: 4, seconds: null, until: null, pictureOf: "p1" }],
])

const COURSE = "Knee rehab"

describe("toReportView", () => {
  const { finished, state } = toReportView(output, sources, COURSE)

  it("joins the teaching into paragraphs and leaves the other lists line by line, with sources", () => {
    expect(state).toBe("ready")
    const [neck] = finished!.modules[0].chapters
    expect(neck.sections.map((s) => [s.key, s.lines.map((l) => l.text)])).toEqual([
      ["teaching", ["A. B."]],
      ["tests_and_exercises", ["T.", "U."]],
    ])
    expect(neck.sections[0].lines[0].sources).toEqual([
      expect.objectContaining({ label: "Neck.pdf, page 4", href: "/admin/study/courses/c1/files/f1?page=4" }),
    ])
  })

  it("leaves out a chapter with nothing in it, and still counts what it dropped", () => {
    expect(finished!.modules.map((m) => [m.id, m.chapters.map((c) => c.title)])).toEqual([
      ["m1", ["Neck"]],
      ["none", ["Gone"]],
    ])
    expect(finished).toMatchObject({ droppedLines: 5, unreadFiles: 2, madeOn: "18 Dec 2026" })
  })

  it("files in no module are Other files beside a module, and go by the course's name when they are all it has", () => {
    expect(finished!.modules.map((m) => m.title)).toEqual(["Module 1", "Other files"])
    const alone = { ...output, content: { ...content, modules: content.modules.slice(1) } }
    expect(toReportView(alone, sources, COURSE).finished!.modules.map((m) => m.title)).toEqual([COURSE])
  })

  it("a file deleted since says Source removed", () => {
    expect(finished!.modules[1].chapters[0].sections[0].lines[0].sources).toEqual([
      { label: "Source removed", href: null, pictureUrl: null },
    ])
  })

  it("asks for every passage every chapter cites", () => {
    expect(citedIds(content)).toEqual(["p1", "p1", "p1", "p1", "p9"])
  })
})

it("a file deleted or moved since it was made shows as a change, as for the overview", () => {
  const modules = [
    { id: "m1", title: "Neck", position: 0 },
    { id: "m2", title: "Hip", position: 1 },
  ]
  const file = (id: string, module_id: string | null) =>
    ({ id, module_id, lesson_id: null, original_name: id, status: "ready" }) as const
  const now = (files: ReturnType<typeof file>[]) =>
    groupPassages(
      { modules, lessons: [], files },
      files.map((f) => ({ id: `${f.id}-0`, file_id: f.id, position: 0 })),
    )
  const made = now([file("f1", "m1"), file("f2", "m1"), file("f3", "m2")]).map((m) => ({
    ...m,
    title: "",
    chapters: [],
  }))
  const changes = (files: ReturnType<typeof file>[]) =>
    overviewChanges(made, now(files), modules, COURSE).map((c) => `${c.change} ${c.title}`)
  expect(changes([file("f1", "m1"), file("f2", "m1"), file("f3", "m2")])).toEqual([])
  expect(changes([file("f1", "m1"), file("f3", "m2")])).toEqual(["changed Neck"])
  expect(changes([file("f1", "m1"), file("f2", null), file("f3", "m2")])).toEqual(["changed Neck", "new Other files"])
})

// What a flag is checked against: it must be the words on the page, whatever kind of write-up it is.
describe("shownLines", () => {
  it("of a report are the paragraphs and lines of its page", () => {
    const view = toReportView(output, new Map(), COURSE)
    const onPage = view.finished!.modules.flatMap((m) => m.chapters.flatMap((c) => c.sections.flatMap((s) => s.lines)))
    expect(shownLines(content)).toEqual(onPage.map((l) => l.text))
    expect(shownLines(content)).toEqual(["A. B.", "T.", "U.", "C."])
  })

  it("of an overview, an audio and a topic's page are every line, and of nothing none", () => {
    const section = (key: string, ...lines: string[]) => ({ key, lines: lines.map((l) => line(l, "p1")) })
    const part = (...sections: ReturnType<typeof section>[]) => ({ sections, dropped: 0, title: "", source_hash: "" })
    expect(
      shownLines({
        modules: [{ ...part(section("key_ideas", "A.", "B.")), module_id: "m1" }],
        course: part(section("rules_of_thumb", "C.")),
        unread_files: 0,
      } as unknown as OverviewContent),
    ).toEqual(["A.", "B.", "C."])
    expect(
      shownLines({ audio_path: "a.mp3", chapters: [{ title: "T", lines: [line("Said."), line("Twice.")] }] } as never),
    ).toEqual(["Said.", "Twice."])
    const topic = {
      covered: true,
      sections: {
        summary: [line("S.")],
        agree: [line("Both.")],
        differ: [{ about: "x", sides: [line("One."), line("Other.")] }],
        hands_on: [line("H.")],
        refer: [line("R.")],
      },
    }
    expect(shownLines(topic as never).sort()).toEqual(["Both.", "H.", "One.", "Other.", "R.", "S."])
    expect(shownLines(null)).toEqual([])
  })
})
