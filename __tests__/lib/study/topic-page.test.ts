// @vitest-environment node
import { describe, it, expect, vi } from "vitest"

const createMock = vi.hoisted(() => vi.fn())
vi.mock("@/functions/src/ai/openrouter", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/functions/src/ai/openrouter")>()),
  getOpenRouterClient: () => ({ chat: { completions: { create: createMock } } }),
}))
vi.mock("@/functions/src/ai/embeddings", () => ({ embedTexts: async (texts: string[]) => texts.map(() => [0]) }))

import { course, fakeModel, RUN } from "@/functions/src/__tests__/study-write-up-fakes"
import { generateTopic } from "@/functions/src/study/generate-topic"
import type { StudyTopicOutput } from "@/lib/db/study-outputs"
import type { TopicContent } from "@/lib/study/topic-plan"
import { citedIds } from "@/lib/study/overview-view"
import { isTopicOutOfDate, toTopicPageView, type TopicLibrary } from "@/lib/study/topic-page"

const line = (text: string, course_ids: string[], ...cites: string[]) => ({ text, course_ids, cites })
const content: TopicContent = {
  title: "Serratus",
  covered: true,
  read_at: "2026-12-18T10:00:00.000Z",
  dropped: 2,
  courses: ["c1", "c2", "gone"].map((course_id) => ({ course_id, title: `Old ${course_id}` })),
  sections: {
    summary: [line("One.", ["c1"], "p1"), line("Gone's.", ["gone"], "x"), line("One more.", ["c1"], "p1")],
    agree: [line("Both.", ["c1", "gone"], "p1", "x")],
    differ: [
      {
        about: "how long to rest",
        sides: [
          { course_id: "c2", text: "A week.", cites: ["p2"] },
          { course_id: "gone", text: "None.", cites: ["x"] },
        ],
      },
    ],
    hands_on: [line("Release it.", ["c2"], "p2")],
    refer: [line("Refer if numb.", ["c2"], "p2")],
  },
}
const output = (extra: Partial<StudyTopicOutput> = {}) =>
  ({
    status: "ready",
    content,
    error: null,
    dropped_lines: 99,
    run_token: "secret-key",
    generated_at: "2026-12-18T10:05:00.123+00:00",
    checked_at: null,
    checked_by: null,
    ...extra,
  }) as StudyTopicOutput
const courses = [
  { id: "c1", title: "Shoulder" },
  { id: "c2", title: "Neck" },
  { id: "c3", title: "Not on it" },
]
const source = (courseId: string) => ({
  courseId,
  fileId: `f-${courseId}`,
  fileName: `${courseId}.pdf`,
  page: 4,
  seconds: null,
  until: null,
  pictureOf: null,
})
const sources = new Map([
  ["p1", source("c1")],
  ["p2", source("c2")],
])
const show = (extra?: Partial<StudyTopicOutput>, by: string | null = null) =>
  toTopicPageView(output(extra), courses, sources, by)
const GONE = { id: "gone", title: "A course you removed", here: false }

describe("toTopicPageView", () => {
  it("groups by course with their names now, and links each source to its own course", () => {
    const { says, agree, differ, handsOn, refer, ...rest } = show().finished!
    expect(rest).toMatchObject({ covered: true, droppedLines: 2, checked: null })
    expect(rest.courses).toEqual([
      { id: "c1", title: "Shoulder", here: true },
      { id: "c2", title: "Neck", here: true },
      GONE,
    ])
    // Only the courses that say something; the deleted one keeps its points.
    expect(says.map((s) => [s.course.title, s.lines.map((l) => l.text)])).toEqual([
      ["Shoulder", ["One.", "One more."]],
      ["A course you removed", ["Gone's."]],
    ])
    expect(says[1].lines[0].sources).toEqual([{ label: "Source removed", href: null, pictureUrl: null }])
    expect(agree[0].courses).toEqual(["Shoulder", "A course you removed"])
    expect(agree[0].sources[0].href).toBe("/admin/study/courses/c1/files/f-c1?page=4")
    expect(differ[0].sides.map((s) => [s.course.title, s.text])).toEqual([
      ["Neck", "A week."],
      ["A course you removed", "None."],
    ])
    expect(differ[0].sides[0].sources[0].href).toBe("/admin/study/courses/c2/files/f-c2?page=4")
    expect(handsOn.map((h) => h.course.title)).toEqual(["Neck"])
    expect(refer[0]).toMatchObject({ text: "Refer if numb.", courses: ["Neck"] })
  })

  it("says who checked it and when, also while it is made again or after that failed", () => {
    const check = { checked_at: "2026-12-18T12:00:00Z", checked_by: "u1" }
    for (const status of ["ready", "queued", "generating", "failed"] as const) {
      expect(show({ ...check, status }, "you").finished!.checked).toEqual({ on: "18 December 2026", by: "you" })
    }
    expect(show(check).finished!.checked).toEqual({ on: "18 December 2026", by: null })
  })

  it("numbers the removed courses when there is more than one, the same in every section", () => {
    const { says, agree, differ, courses: own } = toTopicPageView(output(), courses.slice(1), sources, null).finished!
    const [first, second] = ["A course you removed (1)", "A course you removed (2)"]
    expect(own.map((c) => c.title)).toEqual([first, "Neck", second])
    expect(says.map((s) => s.course.title)).toEqual([first, second])
    expect(agree[0].courses).toEqual([first, second])
    expect(differ[0].sides.map((s) => s.course.title)).toEqual(["Neck", second])
  })

  it("never hands over the run's key, and has nothing before the first run ends", () => {
    expect(JSON.stringify(show())).not.toContain("secret-key")
    expect(show({ status: "queued", content: null })).toEqual({ state: "writing", reason: null, finished: null })
  })
})

it("citedIds gathers the two sides of a difference too", () => {
  expect([...new Set(citedIds(content))].sort()).toEqual(["p1", "p2", "x"])
})

describe("isTopicOutOfDate", () => {
  const BEFORE = "2026-12-18T09:00:00+00:00"
  const AFTER = "2026-12-18T10:00:01+00:00" // after the courses were read, before the page was finished
  const passage = (id: string, file_id: string, ...body_areas: TopicLibrary["passages"][number]["body_areas"]) => ({
    id,
    file_id,
    body_areas,
  })
  const file = (id: string, processed_at: string | null, status: "ready" | "processing" | "failed" = "ready") => ({
    id,
    status,
    processed_at,
  })
  const cited = ["p1", "p2", "x"].map((id) => passage(id, "old", "shoulder"))
  const check = (over: Partial<TopicLibrary> = {}, area: "shoulder" | null = "shoulder") =>
    isTopicOutOfDate(area, content, { passages: cited, files: [file("old", BEFORE)], ...over })
  const withNew = (p: ReturnType<typeof passage>, f: ReturnType<typeof file>) => ({
    passages: [...cited, p],
    files: [file("old", BEFORE), f],
  })

  it("not when nothing has changed", () => {
    expect(check()).toBe(false)
  })
  it("when any passage it cites is gone, also one side of a difference", () => {
    for (const id of ["p1", "p2", "x"]) expect(check({ passages: cited.filter((p) => p.id !== id) })).toBe(true)
  })
  it("when a passage it does not cite is gone, it is not", () => {
    expect(check({ passages: [...cited, passage("unused", "old", "shoulder")] })).toBe(false)
    expect(check({ passages: cited })).toBe(false)
  })
  it("when a file read since has something about its body area: a new course, or one read while it was written", () => {
    expect(check(withNew(passage("n", "new", "neck", "shoulder"), file("new", AFTER)))).toBe(true)
  })
  it("a general topic: anything read since", () => {
    expect(check(withNew(passage("n", "new"), file("new", AFTER)), null)).toBe(true)
  })
  it.each([
    ["is about another body area", passage("n", "new", "knee"), file("new", AFTER)],
    ["is about none", passage("n", "new"), file("new", AFTER)],
    ["was read before", passage("n", "new", "shoulder"), file("new", BEFORE)],
    ["is still being read", passage("n", "new", "shoulder"), file("new", AFTER, "processing")],
    ["could not be read", passage("n", "new", "shoulder"), file("new", AFTER, "failed")],
    ["was never read", passage("n", "new", "shoulder"), file("new", null)],
  ])("not for a file that %s", (_name, p, f) => {
    expect(check(withNew(p, f))).toBe(false)
  })
  it("a page no course covers is out of date once there is something to read about its area", () => {
    const none = {
      ...content,
      covered: false,
      courses: [],
      sections: { summary: [], agree: [], differ: [], hands_on: [], refer: [] },
    }
    const library = withNew(passage("n", "new", "shoulder"), file("new", AFTER))
    expect(isTopicOutOfDate("shoulder", none, library)).toBe(true)
    expect(isTopicOutOfDate("knee", none, library)).toBe(false)
  })
})

// What is above is written by hand. This is from the writer itself, so a field that only one side renames is caught.
it("reads a page that generateTopic wrote", async () => {
  const db = course(1, { kind: "topic", topic_id: "t1", course_id: null })
  Object.assign(db.tables, {
    study_topics: [{ business_id: RUN.businessId, id: "t1", title: "Serratus" }],
    study_courses: [{ business_id: RUN.businessId, id: "c1", title: "Shoulder", created_at: "1" }],
  })
  vi.spyOn(console, "log").mockImplementation(() => {})
  fakeModel(createMock as never).model() // functions/ has its own vitest, with its own Mock type
  const start = Date.now()
  expect(await generateTopic(db.client, RUN)).toBe("ready")
  const row = db.row as unknown as StudyTopicOutput

  const page = toTopicPageView(row, courses, sources, null).finished!
  expect(page).toMatchObject({ covered: true, droppedLines: 1, courses: [{ id: "c1", title: "Shoulder", here: true }] })
  expect(page.says[0].lines.map((l) => l.text)).toEqual(["Line from call one."])

  const passages = db.tables.study_chunks.map((p) => ({ id: String(p.id), file_id: "f1", body_areas: [] }))
  const readAt = (ms: number) => {
    const files = [{ id: "f1", status: "ready" as const, processed_at: new Date(ms).toISOString() }]
    return isTopicOutOfDate(null, row.content!, { passages, files })
  }
  expect(readAt(start - 1000)).toBe(false)
  expect(readAt(Date.now() + 1000)).toBe(true)
  expect(isTopicOutOfDate(null, row.content!, { passages: [], files: [] })).toBe(true)
})
