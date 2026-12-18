import { describe, it, expect, vi, beforeEach } from "vitest"

const createMock = vi.fn()
vi.mock("../ai/openrouter.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ai/openrouter.js")>()),
  getOpenRouterClient: () => ({ chat: { completions: { create: createMock } } }),
}))
// The fake model's lines count its calls ("Line from call 3."), and no passage has that number.
vi.mock("../study/numbers-and-sides.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../study/numbers-and-sides.js")>()),
  saysNewNumberOrSide: () => false,
}))

import { AI_BALANCE_EMPTY } from "../study/failure-reason.js"
import {
  generateReport,
  groupChapters,
  REPORT_FAILED,
  teachingLines,
  type ReportContent,
} from "../study/generate-report.js"
import { generateWriteUp } from "../study/generate-write-up.js"
import type { LoadedPassage } from "../study/load-passages.js"
import { NOTHING_BACKED_UP, sourceHash, WRITING_TOOK_TOO_LONG } from "../study/run-write-up.js"
import { BIZ, course, error402, fakeModel, isCheck, reply, RUN, type Row } from "./study-write-up-fakes.js"

const { written, model } = fakeModel(createMock)
const reportOf = (modules: number, output: Row = {}) => course(modules, { kind: "report", ...output })
const contentOf = (row: Row) => row.content as ReportContent
const chaptersIn = (content: unknown) => (content as ReportContent).modules.flatMap((m) => m.chapters)
const nothing = { teaching: [], tests_and_exercises: [], rules_of_thumb: [] }

beforeEach(() => {
  vi.resetAllMocks()
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {})
})

describe("groupChapters", () => {
  const p = (file_id: string, file_name: string, extra: Partial<LoadedPassage> = {}): LoadedPassage => ({
    id: `${file_id}-0`,
    business_id: BIZ,
    file_id,
    file_name,
    file_kind: "image",
    module_id: "m1",
    module_title: "M",
    lesson_id: null,
    lesson_title: null,
    text: "One two three.",
    page_number: 1,
    start_seconds: null,
    ...extra,
  })
  const pdf = { file_kind: "pdf" }
  const lesson = (id: string) => ({ lesson_id: id, lesson_title: `Lesson ${id}` })
  const shape = (passages: LoadedPassage[]) => groupChapters(passages).map((c) => [c.title, c.file_ids])

  it("is one chapter a file, named without its extension, with all its passages", () => {
    const out = groupChapters([
      p("a", "Neck v1.2.pdf", pdf),
      p("a", "Neck v1.2.pdf", { ...pdf, id: "a-1" }),
      p("b", "Hip.docx", { file_kind: "document" }),
    ])
    expect(out.map((c) => [c.title, c.file_ids, c.passages.length, c.words])).toEqual([
      ["Neck v1.2", ["a"], 2, 6],
      ["Hip", ["b"], 1, 3],
    ])
    expect(out[0].source_hash).toBe(sourceHash(["a-0", "a-1"]))
  })

  it("puts pictures next to each other in one place together, and no others", () => {
    expect(shape([p("a", "a.png"), p("b", "b.jpg"), p("c", "c.pdf", pdf), p("d", "d.png")])).toEqual([
      ["Pictures", ["a", "b"]],
      ["c", ["c"]],
      ["d", ["d"]],
    ])
  })

  it("pictures of a lesson take its name, and another lesson's or the module's own stay apart", () => {
    const names = [
      p("a", "a.png", lesson("1")),
      p("b", "b.png", lesson("1")),
      p("c", "c.png", lesson("2")),
      p("d", "d.png"),
      p("e", "e.png"),
    ]
    expect(shape(names)).toEqual([
      ["Lesson 1", ["a", "b"]],
      ["c", ["c"]],
      ["Pictures", ["d", "e"]],
    ])
  })

  it.each([
    ["How-Posture-Impacts_Pain.pdf", "How Posture Impacts Pain"],
    ["--Neck__v2.pdf", "Neck v2"],
    ["Follow-up of the neck.pdf", "Follow-up of the neck"],
    ["___.pdf", "___"],
  ])("a file named %s is the chapter %s: dashes are spaces only in a name without spaces", (name, title) => {
    expect(shape([p("a", name, pdf)])).toEqual([[title, ["a"]]])
  })

  it("a Loom's title is kept as it is: it has no extension, and its dashes are its own", () => {
    for (const name of ["Part 1.2", "Follow-up"]) {
      expect(shape([p("a", name, { file_kind: "loom" })])).toEqual([[name, ["a"]]])
    }
  })
})

it("allows more lines of teaching for a longer chapter, from 4 to 40", () => {
  expect([0, 200, 474, 475, 2000, 9000].map(teachingLines)).toEqual([4, 4, 9, 10, 40, 40])
})

describe("generateReport", () => {
  it("writes each chapter from its own passages, saves after each, and finishes in one write", async () => {
    model()
    const { client, row, tables, queries } = reportOf(2)
    tables.study_files.push({ ...tables.study_files[0], id: "f9", status: "processing" })
    expect(await generateReport(client, RUN)).toBe("ready")

    expect(written).toHaveLength(2)
    expect(written[0]).toContain("Passage 1 of file 1.")
    expect(written[0]).not.toContain("file 2")
    expect(row).toMatchObject({ status: "ready", draft: null, error: null, dropped_lines: 2 })
    expect(row.cost_usd).toBeCloseTo(0.022, 10)
    expect(contentOf(row)).toEqual({
      modules: [1, 2].map((n) => ({
        module_id: `m${n}`,
        title: `Module ${n}`,
        source_hash: sourceHash([`f${n}-0`, `f${n}-1`]),
        chapters: [
          {
            file_ids: [`f${n}`],
            title: `file ${n}`,
            source_hash: sourceHash([`f${n}-0`, `f${n}-1`]),
            sections: [
              { key: "teaching", lines: [{ text: `Line from call ${n}.`, cites: [`f${n}-0`] }] },
              { key: "tests_and_exercises", lines: [] },
              { key: "rules_of_thumb", lines: [] },
            ],
            dropped: 1,
          },
        ],
      })),
      unread_files: 1,
    })
    const writes = queries.filter((q) => q.op === "update").map((q) => q.payload!)
    expect(writes.map((w) => "content" in w)).toEqual([false, false, false, true])
    expect(writes.slice(1, 3).map((w) => chaptersIn(w.draft).length)).toEqual([1, 2])
    for (const q of queries) expect(q.eq.business_id, q.table).toBe(BIZ)
  })

  it("sets the teaching limit from the chapter's words, and the log has counts only", async () => {
    model()
    const { client, tables } = reportOf(2)
    tables.study_chunks[0].text = "word ".repeat(996) // and 5 more in its other passage
    await generateReport(client, RUN)
    const systems = createMock.mock.calls
      .map((c) => c[0])
      .filter((b) => !isCheck(b))
      .map((b) => b.messages[0].content)
    for (const s of systems) {
      expect(s).toContain("Any line may be read alone")
      expect(s).toContain("Do not give the same fact in two sections.")
    }
    expect(systems.map((s: string) => s.match(/Up to \d+ lines/g))).toEqual([
      ["Up to 20 lines", "Up to 16 lines", "Up to 8 lines"],
      ["Up to 4 lines", "Up to 16 lines", "Up to 8 lines"],
    ])
    const logged = vi.mocked(console.log).mock.calls.map((c) => c.join(" "))
    expect(logged).toHaveLength(2)
    expect(logged[0]).toBe(
      "[study] report out-1, chapter 1 of 2: kept 1, left out: no_source 0, unknown_source 1, other_business 0, empty 0, unsupported 0",
    )
  })

  it("files in no module come last, under Other files", async () => {
    model()
    const { client, row, tables } = reportOf(2)
    tables.study_files[0].module_id = null
    await generateReport(client, RUN)
    expect(contentOf(row).modules.map((m) => [m.module_id, m.title, m.chapters.map((c) => c.title)])).toEqual([
      ["m2", "Module 2", ["file 2"]],
      [null, "Other files", ["file 1"]],
    ])
  })

  it("a course with one file is one chapter", async () => {
    model()
    const { client, row } = reportOf(1)
    expect(await generateReport(client, RUN)).toBe("ready")
    expect(chaptersIn(row.content)).toHaveLength(1)
    expect(written).toHaveLength(1)
  })

  it("a chapter with no kept lines stays in the content, with what it left out", async () => {
    const { client, row } = reportOf(2)
    model((n) => n === 1 && reply({ ...nothing, teaching: [{ text: "A.", cites: ["P9"] }] }, 0.01))
    expect(await generateReport(client, RUN)).toBe("ready")
    expect(chaptersIn(row.content).map((c) => [c.sections[0].lines.length, c.dropped])).toEqual([
      [0, 1],
      [1, 1],
    ])
    expect(row.dropped_lines).toBe(2)
  })

  it("402 in the middle: failed, the old report stays, the spend is recorded, and carrying on pays only for the rest", async () => {
    const old = { modules: [], unread_files: 0 }
    const { client, row, tables } = reportOf(4, { content: old })
    model((n) => {
      if (n === 3) throw error402()
    })
    expect(await generateReport(client, RUN)).toBe("failed")
    expect(row).toMatchObject({ status: "failed", error: AI_BALANCE_EMPTY, content: old, dropped_lines: 2 })
    expect(row.cost_usd).toBeCloseTo(0.022, 10)
    expect(chaptersIn(row.draft).map((c) => c.file_ids)).toEqual([["f1"], ["f2"]])

    // The first is kept (under its new name), the second was read again, the other two are new.
    Object.assign(row, { status: "queued", run_token: "run-2" })
    tables.study_files[0].original_name = "Renamed.pdf"
    tables.study_chunks.find((c) => c.id === "f2-1")!.id = "f2-new"
    model()
    expect(await generateReport(client, { ...RUN, runToken: "run-2" })).toBe("ready")
    expect(written.map((w) => w.match(/file \d/)![0])).toEqual(["file 2", "file 3", "file 4"])
    expect(chaptersIn(row.content).map((c) => c.title)).toEqual(["Renamed", "file 2", "file 3", "file 4"])
    expect(row.cost_usd).toBeCloseTo(0.022 + 0.033, 10)
  })

  it("a chapter whose file moved to another module is kept, not paid for again", async () => {
    const { client, row, tables } = reportOf(3)
    model((n) => {
      if (n === 3) throw error402()
    })
    await generateReport(client, RUN)
    Object.assign(row, { status: "queued", run_token: "run-2" })
    tables.study_files[0].module_id = "m2"
    model()
    expect(await generateReport(client, { ...RUN, runToken: "run-2" })).toBe("ready")
    expect(written).toHaveLength(1)
    expect(contentOf(row).modules.map((m) => [m.module_id, m.chapters.map((c) => c.title)])).toEqual([
      ["m2", ["file 1", "file 2"]],
      ["m3", ["file 3"]],
    ])
  })

  it("ends failed, with no draft, when not one line survived", async () => {
    const { client, row } = reportOf(2)
    model(() => reply(nothing, 0.01))
    expect(await generateReport(client, RUN)).toBe("failed")
    expect(row).toMatchObject({ error: NOTHING_BACKED_UP, content: null, draft: null, cost_usd: 0.02 })
  })

  it("says so in its own words for an unknown error, and stops at the time limit keeping the draft", async () => {
    const first = reportOf(1)
    model(() => {
      throw new Error("socket hang up")
    })
    await generateReport(first.client, RUN)
    expect(first.row.error).toBe(REPORT_FAILED)

    const { client, row } = reportOf(3)
    model((n, signal) =>
      n < 2
        ? undefined
        : new Promise((_, reject) => signal!.addEventListener("abort", () => reject(new Error("aborted")))),
    )
    expect(await generateReport(client, RUN, 60)).toBe("failed")
    expect(row.error).toBe(WRITING_TOOK_TOO_LONG)
    expect(chaptersIn(row.draft)).toHaveLength(1)
  })

  it("a run replaced while writing writes nothing", async () => {
    const { client, row } = reportOf(3)
    model((n) => {
      if (n === 2) Object.assign(row, { run_token: "run-2", draft: null, cost_usd: 0 })
    })
    expect(await generateReport(client, RUN)).toBe("skipped")
    expect(written).toHaveLength(2)
    expect(row).toMatchObject({ run_token: "run-2", draft: null, content: null, cost_usd: 0 })
  })
})

describe("generateWriteUp", () => {
  const both = () => {
    const c = reportOf(2)
    const overview: Row = { ...c.row, id: "out-2", kind: "overview", run_token: "run-o" }
    c.tables.study_outputs.push(overview)
    return { ...c, overview }
  }

  it("writes the kind the row says, and leaves the course's other write-up alone", async () => {
    model()
    const { client, row, overview, queries } = both()
    const before = structuredClone(overview)
    expect(await generateWriteUp(client, RUN)).toBe("ready")
    for (const q of queries) expect(q.eq.business_id, q.table).toBe(BIZ)
    expect(contentOf(row).modules[0].chapters).toHaveLength(1)
    expect(overview).toEqual(before)

    const report = structuredClone(row)
    expect(await generateWriteUp(client, { ...RUN, outputId: "out-2", runToken: "run-o" })).toBe("ready")
    expect(overview.content).toHaveProperty("course")
    expect(row).toEqual(report)
  })

  it("the report's writer never claims an overview's row", async () => {
    model()
    const { client, overview } = both()
    expect(await generateReport(client, { ...RUN, outputId: "out-2", runToken: "run-o" })).toBe("skipped")
    expect(overview.status).toBe("queued")
    expect(createMock).not.toHaveBeenCalled()
  })

  it("both at once: each finishes in its own row", async () => {
    model()
    const { client, row, overview } = both()
    const outcomes = await Promise.all([
      generateWriteUp(client, RUN),
      generateWriteUp(client, { ...RUN, outputId: "out-2", runToken: "run-o" }),
    ])
    expect(outcomes).toEqual(["ready", "ready"])
    expect(contentOf(row).modules[0]).toHaveProperty("chapters")
    expect(overview.content).toHaveProperty("course")
  })

  it.each([
    ["another business's row", { ...RUN, businessId: "biz-2" }, {}],
    ["a row that is gone", { ...RUN, outputId: "none" }, {}],
    ["a kind nothing writes yet", RUN, { kind: "slides" }],
  ])("skips %s without a model call", async (_name, run, output) => {
    model()
    const { client, row } = reportOf(1, output)
    expect(await generateWriteUp(client, run)).toBe("skipped")
    expect(row.status).toBe("queued")
    expect(createMock).not.toHaveBeenCalled()
  })
})
