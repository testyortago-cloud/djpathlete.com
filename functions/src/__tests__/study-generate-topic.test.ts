import { describe, it, expect, vi, beforeEach } from "vitest"

const createMock = vi.fn()
const embedMock = vi.fn()
vi.mock("../ai/openrouter.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ai/openrouter.js")>()),
  getOpenRouterClient: () => ({ chat: { completions: { create: createMock } } }),
}))
vi.mock("../ai/embeddings.js", () => ({ embedTexts: (texts: string[]) => embedMock(texts) }))

import { AI_BALANCE_EMPTY } from "../study/failure-reason.js"
import {
  generateTopic,
  NO_COURSE_READ,
  TOPIC_FAILED,
  type TopicContent,
  type TopicDraft,
} from "../study/generate-topic.js"
import { generateWriteUp } from "../study/generate-write-up.js"
import { NOTHING_BACKED_UP, WRITING_TOOK_TOO_LONG } from "../study/run-write-up.js"
import { BIZ, error402, fakeDb, isCheck, reply, RUN, type Row } from "./study-write-up-fakes.js"

const own = { business_id: BIZ }
/** Courses c1, c2, … of one ready file and `passages` passages each. In the writer's list, course 1's come first. */
function library(
  courses: number,
  { output = {}, passages = 2 }: { output?: Row; passages?: number } = {},
  failOn?: Parameters<typeof fakeDb>[1],
) {
  const ids = Array.from({ length: courses }, (_, i) => `c${i + 1}`)
  const row: Row = {
    ...own,
    id: "out-1",
    kind: "topic",
    topic_id: "t1",
    course_id: null,
    status: "queued",
    run_token: "run-1",
    content: null,
    draft: null,
    error: null,
    dropped_lines: 0,
    cost_usd: 0,
    ...output,
  }
  const tables: Record<string, Row[]> = {
    study_outputs: [row],
    study_topics: [{ ...own, id: "t1", title: "Serratus anterior", status: "kept" }],
    study_courses: ids.map((id) => ({ ...own, id, title: `Course ${id}`, created_at: id })),
    study_files: ids.map((id) => ({
      ...own,
      id: `f-${id}`,
      course_id: id,
      original_name: `${id}.pdf`,
      kind: "pdf",
      module_id: null,
      lesson_id: null,
      status: "ready",
      created_at: id,
    })),
    study_chunks: ids.flatMap((id) =>
      Array.from({ length: passages }, (_, position) => ({
        ...own,
        id: `${id}-${position}`,
        course_id: id,
        file_id: `f-${id}`,
        position,
        text: `Passage ${position} of ${id}. It says how it is done, and when.`,
        page_number: 1,
        start_seconds: null,
      })),
    ),
  }
  return { ...fakeDb(tables, failOn), tables, row }
}

type Line = { text: string; cites: string[] }
const line = (text: string, ...cites: string[]): Line => ({ text, cites })
const FIRST = { summary: [] as Line[], hands_on: [] as Line[], refer: [] as Line[] }
const SECOND = { agree: [] as Line[], differ: [] as { about: unknown; sides: unknown }[] }
const keysOf = (body: { response_format: { json_schema: { schema: { properties: object } } } }) =>
  JSON.stringify(body.response_format.json_schema.schema)
const isConflict = (body: never) => isCheck(body) && keysOf(body).includes('"conflict"')
const userOf = (body: { messages: { role: string; content: string }[] }) =>
  body.messages.find((m) => m.role === "user")!.content
const systemOf = (body: { messages: { role: string; content: string }[] }) =>
  body.messages.find((m) => m.role === "system")!.content

/**
 * The model. Writing costs $0.01, a check of lines $0.001, a check of a difference $0.0001. `backs` says whether a line
 * is backed by the passages shown with it; `conflict` is the answer about each difference, or a thing to do instead.
 */
function model({
  first = FIRST,
  second = SECOND,
  backs = () => true,
  conflict = () => ({ verdicts: [{ line: 1, conflict: true }] }),
  before = () => undefined,
}: {
  first?: Partial<typeof FIRST>
  second?: Partial<typeof SECOND>
  backs?: (text: string, sources: string[]) => boolean
  conflict?: (user: string) => unknown
  before?: (step: "first" | "second" | "check" | "conflict", signal?: AbortSignal) => unknown
} = {}) {
  const calls: { step: string; user: string; system: string }[] = []
  createMock.mockImplementation(async (body, opts?: { signal?: AbortSignal }) => {
    const step = isConflict(body as never)
      ? "conflict"
      : isCheck(body)
        ? "check"
        : keysOf(body).includes('"agree"')
          ? "second"
          : "first"
    calls.push({ step, user: userOf(body), system: systemOf(body) })
    await before(step, opts?.signal)
    if (step === "first") return reply({ ...FIRST, ...first }, 0.01)
    if (step === "second") return reply({ ...SECOND, ...second }, 0.01)
    if (step === "conflict") return reply(conflict(userOf(body)), 0.0001)
    const verdicts = userOf(body)
      .split("</line>")
      .slice(0, -1)
      .map((block, i) => {
        const text = block.match(/<text>(.*?)<\/text>/s)![1]
        const sources = [...block.matchAll(/<source>\n(.*?)\n<\/source>/gs)].map((m) => m[1])
        return { line: i + 1, supported: backs(text, sources) }
      })
    return reply({ verdicts }, 0.001)
  })
  return { calls, steps: () => calls.map((c) => c.step) }
}

const content = (row: Row) => row.content as TopicContent
const texts = (lines: { text: string }[]) => lines.map((l) => l.text)
const empty = { summary: [], agree: [], differ: [], hands_on: [], refer: [] }
/** One line each from courses 1 and 2 (P1 and P3 with two passages a course), so that a second call is made. */
const BOTH = { summary: [line("One says.", "P1"), line("Two says.", "P3")] }

beforeEach(() => {
  vi.resetAllMocks()
  embedMock.mockImplementation(async (t: string[]) => t.map(() => [0]))
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {})
})

describe("a finished page", () => {
  it("holds each section with its courses, saves a draft after the first call, and records the cost", async () => {
    const { client, row, queries } = library(3)
    const { calls, steps } = model({
      first: { ...BOTH, hands_on: [line("Release it.", "P2")], refer: [line("Refer if numb.", "P4")] },
      second: {
        agree: [line("Both say this.", "P1", "P3")],
        differ: [{ about: "how long to rest", sides: [line("A week.", "P2"), line("No rest.", "P4")] }],
      },
    })
    expect(await generateWriteUp(client, RUN)).toBe("ready")
    expect(content(row)).toEqual({
      title: "Serratus anterior",
      covered: true,
      read_at: expect.any(String),
      dropped: 0,
      courses: ["c1", "c2"].map((id) => ({ course_id: id, title: `Course ${id}` })),
      sections: {
        summary: [
          { text: "One says.", cites: ["c1-0"], course_ids: ["c1"] },
          { text: "Two says.", cites: ["c2-0"], course_ids: ["c2"] },
        ],
        agree: [{ text: "Both say this.", cites: ["c1-0", "c2-0"], course_ids: ["c1", "c2"] }],
        differ: [
          {
            about: "how long to rest",
            sides: [
              { course_id: "c1", text: "A week.", cites: ["c1-1"] },
              { course_id: "c2", text: "No rest.", cites: ["c2-1"] },
            ],
          },
        ],
        hands_on: [{ text: "Release it.", cites: ["c1-1"], course_ids: ["c1"] }],
        refer: [{ text: "Refer if numb.", cites: ["c2-1"], course_ids: ["c2"] }],
      },
    })
    // The second call's lines are checked together, and then the shared line once for each course.
    expect(steps()).toEqual(["first", "check", "second", "check", "check", "check", "conflict"])
    expect(row).toMatchObject({ status: "ready", draft: null, error: null, dropped_lines: 0 })
    expect(row.cost_usd).toBeCloseTo(0.0241, 10)
    const drafts = queries.filter((q) => q.payload?.draft).map((q) => q.payload!.draft as TopicDraft)
    expect(drafts).toHaveLength(1)
    expect(drafts[0].passage_ids).toHaveLength(6)

    // The writer is told which passages belong together, never a course's name, and the topic.
    expect(calls[0].user).toContain('<passage id="P3" course="C2">\nPassage 0 of c2.')
    expect(calls[0].user + calls[0].system).not.toContain("Course c")
    expect(calls[0].system).toContain('"Serratus anterior"')
    // Course 3 has no line, so the comparison is not given its passages.
    expect(calls[2].user).toContain("of c2.")
    expect(calls[2].user).not.toContain("of c3.")
    expect(queries.every((q) => q.eq.business_id === BIZ)).toBe(true)
  })

  it("logs counts, and no words of a course or the topic", async () => {
    const { client } = library(2)
    model({ first: BOTH, second: { agree: [line("Both say this.", "P1", "P3")] } })
    await generateTopic(client, RUN)
    const logged = JSON.stringify(vi.mocked(console.log).mock.calls)
    expect(logged).toContain("summary 2, agree 1, differ 0")
    for (const words of ["One says", "Both say", "Passage", "Serratus", "Course"]) expect(logged).not.toContain(words)
  })
})

describe("a page that says nothing about when to refer on", () => {
  const SAYS = { summary: [line("One says.", "P1")] }
  const REFERS = { ...SAYS, refer: [line("Refer if numb.", "P2")] }
  const make = async (first: Partial<typeof FIRST>, gaps: Row[] = [], failOn?: Parameters<typeof fakeDb>[1]) => {
    const { client, tables, row, queries } = library(1, {}, failOn)
    tables.study_questions = gaps
    model({ first })
    return { outcome: await generateTopic(client, RUN), gaps: () => tables.study_questions, row, queries }
  }
  const gap = (gap_status: string, over: Row = {}): Row => ({ ...own, id: "g1", topic_id: "t1", gap_status, ...over })

  it("puts that question on the list of gaps, as asked by nobody", async () => {
    const { outcome, gaps } = await make(SAYS)
    expect(outcome).toBe("ready")
    expect(gaps()).toEqual([
      {
        business_id: BIZ,
        topic_id: "t1",
        question: "Serratus anterior: when should I refer someone on?",
        covered: false,
        answer: { lines: [], left_out: [], unread_files: 0 },
        gap_status: "open",
        times_asked: 0,
      },
    ])
  })

  it.each(["open", "dismissed", "drafted"])("leaves one that is %s already as it is", async (status) => {
    expect((await make(SAYS, [gap(status)])).gaps()).toEqual([gap(status)])
  })

  it("takes an open one off again when the page does say it, and only this topic's", async () => {
    const others = [gap("open", { id: "g2", topic_id: "t2" }), gap("open", { id: "g3", topic_id: null })]
    expect((await make(REFERS, [gap("open"), ...others])).gaps()).toEqual(others)
    for (const status of ["dismissed", "drafted"]) {
      expect((await make(REFERS, [gap(status)])).gaps()).toEqual([gap(status)])
    }
  })

  it("adds none for a page that no course covers, for one that failed, or for one that was replaced", async () => {
    const uncovered = await make({})
    expect([uncovered.outcome, uncovered.gaps()]).toEqual(["ready", []])
    const failed = await make({ summary: [line("Invented.", "P9")] })
    expect([failed.outcome, failed.gaps()]).toEqual(["failed", []])

    const { client, tables, row } = library(1)
    tables.study_questions = []
    model({ first: SAYS, before: (step) => void (step === "check" && (row.run_token = "run-2")) })
    expect(await generateTopic(client, RUN)).toBe("skipped")
    expect(tables.study_questions).toEqual([])
  })

  it("adds none for a page that was replaced at its very last save", async () => {
    const t = library(1, {}, (q) => {
      if (q.payload?.status === "ready") t.row.run_token = "run-2"
      return undefined
    })
    t.tables.study_questions = []
    model({ first: SAYS })
    expect(await generateTopic(t.client, RUN)).toBe("skipped")
    expect(t.tables.study_questions).toEqual([])
  })

  // Removing a suggested topic only marks it (removeStudyTopic): its page is still written, but nobody can open it.
  it("adds none for a suggested topic that he removed in the meantime", async () => {
    const { client, tables } = library(1)
    tables.study_questions = []
    model({ first: SAYS, before: (step) => void (step === "check" && (tables.study_topics[0].status = "dismissed")) })
    expect(await generateTopic(client, RUN)).toBe("ready")
    expect(tables.study_questions).toEqual([])
  })

  it("stays finished when the list of gaps cannot be written, and says so in the log without the topic", async () => {
    const { outcome, row } = await make(SAYS, [], (q) => (q.table === "study_questions" ? "no table" : undefined))
    expect(outcome).toBe("ready")
    expect(row).toMatchObject({ status: "ready", error: null })
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls)
    expect(logged).toContain("no table")
    expect(logged).not.toContain("Serratus")
  })
})

describe("what the second call needs", () => {
  it("one course only: no second call", async () => {
    const { client, row } = library(1)
    const { steps } = model({ first: { summary: [line("One says.", "P1")] } })
    expect(await generateTopic(client, RUN)).toBe("ready")
    expect(steps()).toEqual(["first", "check"])
    expect(content(row).courses.map((c) => c.course_id)).toEqual(["c1"])
  })

  it("two courses with a line about it, not only two courses: no second call for one", async () => {
    const { client } = library(2)
    const { steps } = model({ first: BOTH, backs: (text) => text !== "Two says." })
    expect(await generateTopic(client, RUN)).toBe("ready")
    expect(steps()).toEqual(["first", "check"])
  })
})

describe("a line of more than one course in the first call", () => {
  // P1 is course 1's and P3 course 2's. `alone` says which of the two backs the line by itself.
  const run = async (key: "summary" | "hands_on" | "refer", alone: string[]) => {
    const { client, row } = library(2)
    model({
      first: { [key]: [line("Shared.", "P1", "P3")] },
      backs: (_t, sources) => sources.length > 1 || alone.some((c) => sources[0].includes(c)),
    })
    const outcome = await generateTopic(client, RUN)
    return { outcome, row, sections: content(row)?.sections }
  }
  const shared = { text: "Shared.", cites: ["c1-0", "c2-0"], course_ids: ["c1", "c2"] }

  it.each(["summary", "hands_on", "refer"] as const)("in %s, backed by one: it is that course's", async (key) => {
    const { sections } = await run(key, ["c2"])
    expect(sections).toEqual({ ...empty, [key]: [{ text: "Shared.", cites: ["c2-0"], course_ids: ["c2"] }] })
  })

  it.each(["summary", "hands_on"] as const)("in %s, backed by both: they agree", async (key) => {
    expect((await run(key, ["c1", "c2"])).sections).toEqual({ ...empty, agree: [shared] })
  })

  it("in refer, backed by both: it stays there, with both", async () => {
    expect((await run("refer", ["c1", "c2"])).sections).toEqual({ ...empty, refer: [shared] })
  })

  it("backed by neither alone: left out, and with no other line the page fails", async () => {
    const { outcome, row } = await run("summary", [])
    expect(outcome).toBe("failed")
    expect(row).toMatchObject({ error: NOTHING_BACKED_UP, content: null, draft: null })
  })
})

describe("where they agree", () => {
  it("is not shown when one course's passages do not have the line's number, whatever the check would say", async () => {
    const { client, row, tables } = library(2)
    tables.study_chunks[0].text = "Do 3 sets, and rest well after."
    model({ first: BOTH, second: { agree: [line("Do 3 sets.", "P1", "P3")] } })
    expect(await generateTopic(client, RUN)).toBe("ready")
    expect(content(row).sections.agree).toEqual([])
    expect(row.dropped_lines).toBe(1)
  })

  const agreeing = async (cites: string[], alone: string[], courses = 2) => {
    const { client, row } = library(courses)
    model({
      first: BOTH,
      second: { agree: [line("Shared.", ...cites)] },
      backs: (text, sources) =>
        text !== "Shared." || sources.length > 1 || alone.some((course) => sources[0].includes(course)),
    })
    expect(await generateTopic(client, RUN)).toBe("ready")
    return { agree: content(row).sections.agree, dropped: row.dropped_lines }
  }

  it("a line two courses back up only together is left out", async () => {
    expect(await agreeing(["P1", "P3"], [])).toEqual({ agree: [], dropped: 1 })
  })
  it("a line only one of them backs up is left out", async () => {
    expect(await agreeing(["P1", "P3"], ["c1"])).toEqual({ agree: [], dropped: 1 })
  })
  it("one course's copy of a line is never in the same check as another's", async () => {
    const { client } = library(2)
    const { calls } = model({
      first: { summary: [...BOTH.summary, line("First call.", "P1", "P3")] },
      second: { agree: [line("Second call.", "P2", "P4")] },
    })
    await generateTopic(client, RUN)
    for (const text of ["First call.", "Second call."]) {
      const asked = calls.filter((c) => c.step === "check" && c.user.includes(text)).map((c) => c.user)
      // Once with all its passages, as every line is, and then once for each course.
      expect(asked.map((u) => [u.includes("of c1."), u.includes("of c2.")]).slice(1)).toEqual([
        [true, false],
        [false, true],
      ])
    }
  })

  it("is told what is there already, and a line from the same passages as one of those is left out", async () => {
    const { client, row } = library(2)
    const { calls } = model({
      first: { summary: [...BOTH.summary, line('Both say "rest".', "P1", "P3")] },
      second: { agree: [line("Rest, they both say.", "P3", "P1"), line("Both say load.", "P2", "P4")] },
    })
    expect(await generateTopic(client, RUN)).toBe("ready")
    expect(texts(content(row).sections.agree)).toEqual(['Both say "rest".', "Both say load."])
    expect(row.dropped_lines).toBe(1)
    const asked = calls.find((c) => c.step === "second")!.system
    expect(asked).toContain(JSON.stringify('Both say "rest".'))
    expect(asked).not.toContain("One says.")
  })

  it("two lines of the second call may come from the same passages: one slide can hold two facts", async () => {
    const { client, row } = library(2)
    const { calls } = model({
      first: BOTH,
      second: { agree: [line("Both say rest.", "P1", "P3"), line("Both say load.", "P1", "P3")] },
    })
    await generateTopic(client, RUN)
    expect(content(row).sections.agree).toHaveLength(2)
    expect(calls.find((c) => c.step === "second")!.system).not.toContain("already")
  })

  it("a line that names one course is left out", async () => {
    expect(await agreeing(["P1"], ["c1"])).toEqual({ agree: [], dropped: 1 })
  })
  it("keeps only the citations of the courses that back it up", async () => {
    const { client, row } = library(3)
    model({
      first: { summary: [...BOTH.summary, line("Three says.", "P5")] },
      second: { agree: [line("Shared.", "P1", "P3", "P5")] },
      backs: (text, sources) => text !== "Shared." || sources.length > 1 || !sources[0].includes("c2"),
    })
    expect(await generateTopic(client, RUN)).toBe("ready")
    expect(content(row).sections.agree).toEqual([
      { text: "Shared.", cites: ["c1-0", "c3-0"], course_ids: ["c1", "c3"] },
    ])
    expect(row.dropped_lines).toBe(0)
  })
})

describe("where they differ", () => {
  const sides = [line("A week.", "P2"), line("No rest.", "P4")]
  const GOOD = { about: "how long to rest", sides }
  const differing = async (differ: (typeof SECOND)["differ"], more: Parameters<typeof model>[0] = {}) => {
    const { client, row } = library(2)
    const { calls, steps } = model({ first: BOTH, second: { differ }, ...more })
    expect(await generateTopic(client, RUN)).toBe("ready")
    return { differ: content(row).sections.differ, dropped: row.dropped_lines, asked: steps(), calls }
  }

  it("shows the last check the question, the sides and their passages", async () => {
    const { differ, calls } = await differing([GOOD])
    expect(differ).toHaveLength(1)
    const asked = calls.find((c) => c.step === "conflict")!.user
    for (const words of ["how long to rest", "A week.", "Passage 1 of c1.", "No rest.", "Passage 1 of c2."]) {
      expect(asked).toContain(words)
    }
  })

  it.each([
    ["both sides from one course", { ...GOOD, sides: [line("A week.", "P1"), line("No rest.", "P2")] }, 2],
    [
      "two sides from one course and one from another",
      { ...GOOD, sides: [line("A week.", "P1"), line("No rest.", "P2"), line("No rest.", "P4")] },
      3,
    ],
    ["one side only", { ...GOOD, sides: [line("A week.", "P1")] }, 1],
    ["a side that cites two courses", { ...GOOD, sides: [line("A week.", "P1", "P3"), line("No rest.", "P4")] }, 2],
    ["a side with an invented source", { ...GOOD, sides: [sides[0], line("No rest.", "P99")] }, 2],
    ["a digit in its name", { ...GOOD, about: "rest after 2 weeks" }, 2],
    ["a name of eleven words", { ...GOOD, about: "a b c d e f g h i j k" }, 2],
    ["no name", { ...GOOD, about: " " }, 2],
    ["no list of sides", { ...GOOD, sides: "none" }, 1],
  ])("leaves out one with %s, without asking about it", async (_name, item, dropped) => {
    const out = await differing([item])
    expect(out).toMatchObject({ differ: [], dropped })
    expect(out.asked).not.toContain("conflict")
  })

  it("leaves out one with sides from three courses, without asking about it", async () => {
    const { client, row } = library(3)
    const { steps } = model({
      first: { summary: [...BOTH.summary, line("Three says.", "P5")] },
      second: { differ: [{ ...GOOD, sides: [...sides, line("It depends.", "P5")] }] },
    })
    expect(await generateTopic(client, RUN)).toBe("ready")
    expect([content(row).sections.differ, row.dropped_lines]).toEqual([[], 3])
    expect(steps()).not.toContain("conflict")
  })

  it("three sides are not two because one of them failed its check", async () => {
    const three = { ...GOOD, sides: [...sides, line("Rest a little.", "P1")] }
    const out = await differing([three], { backs: (text) => text !== "Rest a little." })
    expect(out).toMatchObject({ differ: [], dropped: 3 })
    expect(out.asked).not.toContain("conflict")
  })

  it("leaves out one whose side fails its check, and keeps the next one", async () => {
    const next = { about: "which side to load", sides: [line("Left.", "P1"), line("Right.", "P3")] }
    const { differ, dropped } = await differing([GOOD, next], { backs: (text) => text !== "No rest." })
    expect(differ.map((d) => d.about)).toEqual(["which side to load"])
    expect(dropped).toBe(2)
  })

  it.each([
    ["says no", { verdicts: [{ line: 1, conflict: false }] }],
    ["cannot be read", "Yes, they differ."],
    ["gives no verdict", { verdicts: [] }],
    ["answers another question", { verdicts: [{ line: 2, conflict: true }] }],
    ["says yes as text", { verdicts: [{ line: 1, conflict: "true" }] }],
    ["answers twice", { verdicts: [{ line: 1, conflict: true }, { line: 1, conflict: false }] }], // prettier-ignore
  ])("leaves out one when the last check %s", async (_name, answer) => {
    expect(await differing([GOOD], { conflict: () => answer })).toMatchObject({ differ: [], dropped: 2 })
  })
})

describe("hands-on options", () => {
  it("leaves out one whose passages hold only a name, and keeps one with a passage that says more", async () => {
    const { client, row, tables } = library(1, { passages: 3 })
    const [one, two, how] = tables.study_chunks
    one.text = "All Fours Belly Lift"
    two.text = "All Fours Belly Lift\nw/Alternate Arm Lift"
    how.text = "All Fours Belly Lift\n• Round the upper back and exhale fully, 5 breaths"
    model({
      first: {
        summary: [line("It is easy to forget.", "P1")],
        hands_on: [line("Belly lifts are options.", "P1", "P2"), line("Exhale fully in a belly lift.", "P1", "P3")],
      },
    })
    expect(await generateTopic(client, RUN)).toBe("ready")
    expect(texts(content(row).sections.hands_on)).toEqual(["Exhale fully in a belly lift."])
    // Only there: a short slide can well be a fact.
    expect(texts(content(row).sections.summary)).toEqual(["It is easy to forget."])
    expect(row.dropped_lines).toBe(1)
  })
})

describe("when to refer on", () => {
  it("a line with no source is left out, and an empty list is a finished page", async () => {
    const { client, row } = library(1)
    model({ first: { summary: [line("One says.", "P1")], refer: [line("Refer to a doctor.")] } })
    expect(await generateTopic(client, RUN)).toBe("ready")
    expect(content(row).sections.refer).toEqual([])
    expect(row.dropped_lines).toBe(1)
  })
})

describe("nothing to write", () => {
  it("no course covers the topic: finished, not failed, and said so", async () => {
    const { client, row } = library(2)
    const { steps } = model()
    expect(await generateTopic(client, RUN)).toBe("ready")
    expect(content(row)).toMatchObject({
      title: "Serratus anterior",
      covered: false,
      dropped: 0,
      courses: [],
      sections: empty,
    })
    expect(row).toMatchObject({ status: "ready", draft: null, error: null })
    expect(steps()).toEqual(["first"])
  })

  it("lines written and all left out: failed, and Try again starts from nothing", async () => {
    const { client, row } = library(2)
    model({ first: BOTH, backs: () => false })
    expect(await generateTopic(client, RUN)).toBe("failed")
    expect(row).toMatchObject({ error: NOTHING_BACKED_UP, draft: null })
  })

  it("no course has been read: failed in plain words, spending nothing", async () => {
    const { client, row, tables } = library(1)
    tables.study_files[0].status = "processing"
    model()
    expect(await generateTopic(client, RUN)).toBe("failed")
    expect(row.error).toBe(NO_COURSE_READ)
    expect(createMock).not.toHaveBeenCalled()
    expect(embedMock).not.toHaveBeenCalled()
  })
})

describe("what reaches the writer", () => {
  it("never a passage of another business, or of a file being read again", async () => {
    const { client, tables } = library(2)
    tables.study_chunks.push(
      { ...tables.study_chunks[0], id: "x1", business_id: "biz-2", text: "Theirs." },
      { ...tables.study_chunks[0], id: "x2", file_id: "again", text: "Being read again." },
    )
    tables.study_files.push({ ...tables.study_files[0], id: "again", status: "processing" })
    const { calls } = model({ first: BOTH })
    await generateTopic(client, RUN)
    const sent = JSON.stringify(calls)
    expect(sent).toContain("Passage 0 of c1.")
    expect(sent).not.toContain("Theirs.")
    expect(sent).not.toContain("Being read again.")
  })

  it("five courses where one is huge: every passage of the small ones", async () => {
    const { client, tables } = library(5)
    for (let n = 2; n < 100; n++) {
      tables.study_chunks.push({ ...tables.study_chunks[0], id: `c1-${n}`, position: n, text: `Passage ${n} of c1.` })
    }
    const { calls } = model()
    await generateTopic(client, RUN)
    for (const c of ["c2", "c3", "c4", "c5"]) expect(calls[0].user.split(`of ${c}.`)).toHaveLength(3)
    expect(calls[0].user.split("of c1.")).toHaveLength(13)
  })
})

describe("what the page says about itself", () => {
  it("when its courses were read, before the writing, and what was left out of it", async () => {
    const { client, row } = library(2)
    let wrote = ""
    model({
      first: { summary: [...BOTH.summary, line("Not so.", "P2")] },
      backs: (text) => text !== "Not so.",
      before: async (step) => {
        if (step !== "first") return
        await new Promise((done) => setTimeout(done, 5))
        wrote = new Date().toISOString()
      },
    })
    expect(await generateTopic(client, RUN)).toBe("ready")
    expect(content(row)).toMatchObject({ dropped: 1, read_at: expect.any(String) })
    expect(content(row).read_at < wrote).toBe(true)
    expect(content(row).read_at < (row.generated_at as string)).toBe(true)
  })

  const checked = { checked_at: "2026-12-18T10:00:00Z", checked_by: "u1" }
  it("a new text has not been checked by anybody, and loses the old one's mark in the write that saves it", async () => {
    const { client, row, queries } = library(2, { output: checked })
    model({ first: BOTH })
    expect(await generateTopic(client, RUN)).toBe("ready")
    expect(row).toMatchObject({ checked_at: null, checked_by: null })
    const writes = queries.filter((q) => q.payload && "checked_at" in q.payload)
    expect(writes.map((w) => "content" in w.payload!)).toEqual([true])
  })
  it("a run that fails leaves the old text and its mark", async () => {
    const old = { title: "Before" }
    const { client, row } = library(2, { output: { ...checked, content: old } })
    model({
      first: BOTH,
      before: () => {
        throw new Error("boom")
      },
    })
    expect(await generateTopic(client, RUN)).toBe("failed")
    expect(row).toMatchObject({ ...checked, content: old })
  })
})

describe("stopping and carrying on", () => {
  const SECOND_OK = { agree: [line("Both say this.", "P1", "P3")] }
  const again = (row: Row) => Object.assign(row, { status: "queued", run_token: "run-1", error: null })

  it("the second call fails: Try again keeps the first one's lines and does not search or pay for them again", async () => {
    const { client, row } = library(2)
    model({
      first: BOTH,
      before: (step) => {
        if (step === "second") throw new Error("boom")
      },
    })
    expect(await generateTopic(client, RUN)).toBe("failed")
    expect(row).toMatchObject({ status: "failed", error: TOPIC_FAILED, content: null })
    expect(row.cost_usd).toBeCloseTo(0.011, 10)

    again(row)
    embedMock.mockClear()
    const { steps } = model({ second: SECOND_OK })
    expect(await generateTopic(client, RUN)).toBe("ready")
    expect(steps()).toEqual(["second", "check", "check", "check"])
    expect(embedMock).not.toHaveBeenCalled()
    expect(texts(content(row).sections.summary)).toEqual(["One says.", "Two says."])
    expect(texts(content(row).sections.agree)).toEqual(["Both say this."])
    expect(row.cost_usd).toBeCloseTo(0.011 + 0.013, 10)
  })

  it("a file read again since: the draft is not used", async () => {
    const { client, row, tables } = library(2)
    const draft = { source_hash: "old", passage_ids: ["gone"], sections: [], dropped: 4 }
    Object.assign(row, { draft })
    tables.study_chunks[0].id = "c1-new"
    const { steps } = model({ first: BOTH })
    expect(await generateTopic(client, RUN)).toBe("ready")
    expect(steps()[0]).toBe("first")
    expect(content(row).sections.summary[0].cites).toEqual(["c1-new"])
    expect(row.dropped_lines).toBe(0)
  })

  // The spend before the balance ran out: the writing 0.01, a check of lines 0.001, of a difference 0.0001.
  const DIFFER = { differ: [{ about: "rest", sides: [line("A week.", "P2"), line("No rest.", "P4")] }] }
  it.each([
    ["the first call", "first", 1, 0, false],
    ["its check", "check", 1, 0.01, false],
    ["the check of a shared line", "check", 2, 0.011, true],
    ["the same for the next course", "check", 3, 0.012, true],
    ["the second call", "second", 1, 0.013, true],
    ["its check", "check", 4, 0.023, true],
    ["the check for each course", "check", 5, 0.024, true],
    ["the same for the next course", "check", 6, 0.025, true],
    ["the check of a difference", "conflict", 1, 0.026, true],
  ])("a 402 in %s (%s %i): failed with what was spent", async (_name, at, nth, spent, hasDraft) => {
    const { client, row } = library(2)
    let seen = 0
    model({
      first: { summary: [...BOTH.summary, line("Shared.", "P2", "P4")] },
      second: { ...SECOND_OK, ...DIFFER },
      before: (step) => {
        if (step === at && ++seen === nth) throw error402()
      },
    })
    expect(await generateTopic(client, RUN)).toBe("failed")
    expect(row).toMatchObject({ status: "failed", error: AI_BALANCE_EMPTY, content: null })
    expect(row.cost_usd).toBeCloseTo(spent, 10)
    expect(row.draft !== null).toBe(hasDraft)
  })

  it("a 402 in the search says so too", async () => {
    const { client, row } = library(2)
    embedMock.mockRejectedValue(error402())
    expect(await generateTopic(client, RUN)).toBe("failed")
    expect(row).toMatchObject({ error: AI_BALANCE_EMPTY, cost_usd: 0 })
  })

  it("the time limit: stopped, in plain words, with the draft kept", async () => {
    const { client, row } = library(2)
    model({
      first: BOTH,
      before: (step, signal) =>
        step === "second" &&
        new Promise((_r, reject) => signal!.addEventListener("abort", () => reject(new Error("aborted")))),
    })
    expect(await generateTopic(client, RUN, 30)).toBe("failed")
    expect(row.error).toBe(WRITING_TOOK_TOO_LONG)
    expect(row.draft).not.toBeNull()
  })

  it("two deliveries of one start: one run", async () => {
    const { client } = library(1)
    const { steps } = model({ first: { summary: [line("One says.", "P1")] } })
    const outcomes = await Promise.all([generateTopic(client, RUN), generateTopic(client, RUN)])
    expect(outcomes.sort()).toEqual(["ready", "skipped"])
    expect(steps()).toEqual(["first", "check"])
  })

  it("a run that was replaced writes nothing more", async () => {
    const { client, row } = library(2)
    const old = { title: "Before" }
    Object.assign(row, { content: old })
    model({
      first: BOTH,
      before: (step) => {
        if (step === "second") Object.assign(row, { run_token: "run-2", status: "queued", draft: null })
      },
    })
    expect(await generateTopic(client, RUN)).toBe("skipped")
    expect(row).toMatchObject({ status: "queued", run_token: "run-2", content: old, draft: null })
  })

  it.each(["first", "second"])("a topic removed during the %s call: the run stops quietly", async (at) => {
    const { client, tables } = library(2)
    model({
      first: BOTH,
      before: (step) => {
        // As the database does: the page goes with its topic.
        if (step === at) tables.study_topics = tables.study_outputs = []
      },
    })
    expect(await generateTopic(client, RUN)).toBe("skipped")
    expect(tables.study_outputs).toEqual([])
  })
})
