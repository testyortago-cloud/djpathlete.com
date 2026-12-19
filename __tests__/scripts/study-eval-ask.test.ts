// The parts of scripts/study-eval-ask.ts that have rules: reading the set, when to stop, which cost counts, what a
// second run skips, which counts are printed, and where the folder may be. No network, no database, no course words.
import { describe, expect, it } from "vitest"
import {
  collapse,
  DEFAULT_TRIES,
  isAnswer,
  pendingLines,
  readArgs,
  recordAnswer,
  settle,
  startState,
  type Answered,
  type Reads,
  afterAnswer,
  costOf,
  doneIds,
  GUESSED_COST_USD,
  outRefusal,
  pageHit,
  parseSet,
  stopBefore,
  summarise,
  renderSheet,
  type AskResult,
  type EvalSet,
} from "../../scripts/lib/study-eval-ask"
import { AI_BALANCE_EMPTY } from "../../lib/study/failure-reason"

const BUSINESS = "82d5b238-1653-4a04-9d2d-2f65e5a8c225"
const q = (id: string, covered = true, extra: object = {}) => ({ id, covered, question: `question ${id}`, ...extra })
const raw = (questions: object[] = [q("C1"), q("N1", false)]) => ({ business_id: BUSINESS, max_usd: 1, questions })

describe("parseSet", () => {
  it("reads a good set, with the optional fields", () => {
    const set = parseSet(
      raw([q("C1", true, { key_fact: "a fact", pages: [{ course: "A course", page: 3 }], trap: "t" })]),
    )
    expect(set.questions[0]).toMatchObject({ id: "C1", key_fact: "a fact", pages: [{ course: "A course", page: 3 }] })
    expect(set.max_usd).toBe(1)
  })

  it.each([
    ["a missing business", { ...raw(), business_id: undefined }],
    ["a business that is not an id", { ...raw(), business_id: "not-an-id" }],
    ["a missing limit", { ...raw(), max_usd: undefined }],
    ["a limit of nothing", { ...raw(), max_usd: 0 }],
    ["no questions", raw([])],
    ["a question without an id", raw([{ covered: true, question: "x" }])],
    ["a question without covered", raw([{ id: "C1", question: "x" }])],
    ["a question without text", raw([{ id: "C1", covered: true }])],
    ["an empty question", raw([q("C1", true, { question: "" })])],
    ["a blank question", raw([q("C1", true, { question: "   \n" })])],
    ["an empty id", raw([q("", true)])],
    ["a page without a number", raw([q("C1", true, { pages: [{ course: "A" }] })])],
  ])("refuses %s", (_name, input) => {
    expect(() => parseSet(input)).toThrow()
  })

  it("refuses a double id, and names the id", () => {
    expect(() => parseSet(raw([q("C1"), q("N1", false), q("C1")]))).toThrow(/C1/)
  })

  it("never puts a question's own words in a refusal", () => {
    let message = ""
    try {
      parseSet(raw([q("C1", true, { question: "secret words", covered: "yes" })]))
    } catch (err) {
      message = (err as Error).message
    }
    expect(message).not.toBe("")
    expect(message).not.toContain("secret words")
  })
})

describe("costOf", () => {
  it("takes the cost of the audit row", () => {
    expect(costOf(200, 0.0123)).toEqual({ usd: 0.0123, note: null })
    expect(costOf(502, 0)).toEqual({ usd: 0, note: null })
  })
  it("counts $0.18, and says so, when a request that may have spent has no cost", () => {
    for (const status of [200, 502, 500, null]) {
      for (const audit of [undefined, null, "0.01", Number.NaN, -1]) {
        const c = costOf(status, audit)
        expect(c.usd).toBe(GUESSED_COST_USD)
        expect(c.note).toMatch(/0\.18/)
      }
    }
    expect(GUESSED_COST_USD).toBe(0.18)
  })
  it("counts nothing for an answer that cannot have spent: it never reached the model", () => {
    for (const status of [400, 401, 403, 404, 409, 429])
      expect(costOf(status, undefined)).toEqual({ usd: 0, note: null })
  })
})

describe("when to stop", () => {
  const start = { spent: 0, dearest: 0, errorsInARow: 0 }
  it("stops before a question when what was spent plus the dearest so far would pass the limit", () => {
    expect(stopBefore({ ...start, spent: 0.8, dearest: 0.2 }, 1)).toBeNull() // exactly the limit is allowed
    expect(stopBefore({ ...start, spent: 0.81, dearest: 0.2 }, 1)).toMatch(/limit/)
    expect(stopBefore({ ...start, spent: 0.5, dearest: 0.6 }, 1)).toMatch(/limit/)
  })
  it("does not stop before the first question", () => {
    expect(stopBefore(start, 0.01)).toBeNull()
  })

  const ok = { status: 200, body: { answer: {} }, usd: 0.02 }
  it("adds the cost, and keeps the dearest", () => {
    let s = afterAnswer(start, ok).state
    s = afterAnswer(s, { ...ok, usd: 0.05 }).state
    s = afterAnswer(s, { ...ok, usd: 0.01 }).state
    expect(s.spent).toBeCloseTo(0.08)
    expect(s.dearest).toBe(0.05)
  })
  it("carries on after one error and stops after two in a row", () => {
    const bad = { status: 500, body: { error: "x" }, usd: 0 }
    const one = afterAnswer(start, bad)
    expect(one.stop).toBeNull()
    expect(afterAnswer(one.state, bad).stop).toMatch(/two/)
  })
  it("starts the count again after an answer", () => {
    const bad = { status: 500, body: null, usd: 0 }
    let r = afterAnswer(start, bad)
    r = afterAnswer(r.state, ok)
    expect(r.state.errorsInARow).toBe(0)
    expect(afterAnswer(r.state, bad).stop).toBeNull()
  })
  it("counts a broken connection as an error", () => {
    const broken = { status: null, body: null, usd: 0.18 }
    expect(afterAnswer(afterAnswer(start, broken).state, broken).stop).toMatch(/two/)
  })
  it("stops at once on a 402, whether it came as 402 or as the route's sentence for it", () => {
    expect(afterAnswer(start, { status: 402, body: {}, usd: 0 }).stop).toMatch(/balance/)
    expect(afterAnswer(start, { status: 502, body: { error: AI_BALANCE_EMPTY }, usd: 0 }).stop).toMatch(/balance/)
  })
  it("does not take any other 502 for a 402", () => {
    expect(afterAnswer(start, { status: 502, body: { error: "Something went wrong" }, usd: 0 }).stop).toBeNull()
  })
  it("stops on a 429 and says to wait 10 minutes", () => {
    expect(afterAnswer(start, { status: 429, body: {}, usd: 0 }).stop).toMatch(/10 minutes/)
  })
})

let tick = 0
/** Every line has its own `at`, as every real answer has: a line with the same id and `at` replaces the earlier one. */
const line = (id: string, status: number | null, body: unknown = null, usd = 0.01): AskResult => ({
  id,
  at: `2026-12-19T10:00:${String(++tick).padStart(2, "0")}.000Z`,
  status,
  seconds: 5,
  body,
  cost_usd: usd,
  cost_note: null,
  stored: null,
  older_gap: false,
  passages: {},
})
const POINT = { text: "t", courses: ["Course A"] }
const answerBody = (covered: boolean, points: { text: string; courses: string[] }[] = []) => ({
  answer: { question: "x", covered, points, leftOut: 0, notChecked: 0, unreadFiles: 0 },
  problem: null,
})

describe("a second run", () => {
  it("skips the ids that were answered, and asks the errors again", () => {
    const done = doneIds([
      line("C1", 200, answerBody(true)),
      line("C2", 200, answerBody(false)), // "not covered" is an answer
      line("C3", 502, { error: "x" }),
      line("C4", null),
      line("C5", 200, { surprise: true }), // a 200 with no answer in it is not one
    ])
    expect([...done].sort()).toEqual(["C1", "C2"])
  })
  it("keeps an id done when an earlier try was an error", () => {
    expect(doneIds([line("C1", 502, { error: "x" }), line("C1", 200, answerBody(true))]).has("C1")).toBe(true)
  })
})

describe("pageHit", () => {
  const cited = [{ courseId: "id-1", course: "Course A", page: 12 }]
  it("hits when the course (by name or id) and the page both match", () => {
    expect(pageHit([{ course: "course a ", page: 12 }], cited)).toBe(true)
    expect(pageHit([{ course: "id-1", page: 12 }], cited)).toBe(true)
  })
  it("does not hit on the right course and another page, or another course and the same page", () => {
    expect(pageHit([{ course: "Course A", page: 13 }], cited)).toBe(false)
    expect(pageHit([{ course: "Other", page: 12 }], cited)).toBe(false)
  })
  it("hits when any of several expected pages is cited", () => {
    expect(
      pageHit(
        [
          { course: "Other", page: 1 },
          { course: "Course A", page: 12 },
        ],
        cited,
      ),
    ).toBe(true)
  })
})

describe("summarise", () => {
  const set: EvalSet = parseSet(
    raw([
      q("C1", true, { pages: [{ course: "Course A", page: 2 }] }),
      q("C2", true, { pages: [{ course: "Course A", page: 9 }] }),
      q("C3", true),
      q("N1", false),
      q("N2", false),
      q("C4", true),
    ]),
  )
  const cites = (page: number): AskResult["stored"] => ({
    id: "r",
    question: "x",
    times_asked: 1,
    created_at: "",
    last_asked_at: "",
    answer: { lines: [{ text: "t", cites: [`p${page}`], course_ids: ["a"] }], left_out: [], unread_files: 0 },
  })
  const withPassage = (r: AskResult, page: number): AskResult => ({
    ...r,
    stored: cites(page),
    passages: {
      [`p${page}`]: { course_id: "a", course: "Course A", file: "f", page, start_seconds: null, text: "full" },
    },
  })
  const results = [
    withPassage(line("C1", 200, answerBody(true, [POINT]), 0.02), 2), // covered, answered, page hit
    withPassage(line("C2", 200, answerBody(true, [POINT]), 0.03), 5), // covered, answered, wrong page
    line("C3", 200, answerBody(false), 0.01), // covered expected, not answered
    line("N1", 200, answerBody(false), 0.01), // not covered, not answered: right
    line("N2", 200, answerBody(true), 0.01), // not covered expected, answered
    line("C4", 502, { error: "x" }, 0.005),
  ]
  const s = summarise(set, results)

  it("counts what a machine can know", () => {
    expect(s.expectedCovered).toBe(4)
    expect(s.coveredAndAnswered).toBe(2)
    expect(s.expectedNotCovered).toBe(2)
    expect(s.notCoveredAndNotAnswered).toBe(1)
    expect(s.errors).toBe(1)
    expect(s.asked).toBe(6)
  })
  it("counts a cited expected page only among covered, answered questions that name pages", () => {
    expect(s.withPages).toBe(2)
    expect(s.pageHits).toBe(1)
  })
  it("adds every line's cost, also the lines of questions that were asked again", () => {
    expect(s.totalUsd).toBeCloseTo(0.085)
    const again = summarise(set, [...results, line("C4", 200, answerBody(true), 0.04)])
    expect(again.totalUsd).toBeCloseTo(0.125)
    expect(again.errors).toBe(0) // the latest line of C4 is an answer
    expect(again.coveredAndAnswered).toBe(3)
  })
  it("does not count an error on a question that should not be covered as right", () => {
    const withError = summarise(set, [...results.filter((r) => r.id !== "N1"), line("N1", 500, { error: "x" })])
    expect(withError.notCoveredAndNotAnswered).toBe(0)
    expect(withError.errors).toBe(2)
  })
  it("does not count a page hit when the stored row is not the points that came back", () => {
    const other = {
      ...results[0],
      stored: {
        ...results[0].stored!,
        answer: { ...results[0].stored!.answer, lines: [{ text: "other", cites: ["p2"], course_ids: ["a"] }] },
      },
    }
    expect(summarise(set, [other, ...results.slice(1)]).pageHits).toBe(0)
  })
  it("says how many were not asked yet", () => {
    expect(summarise(set, results.slice(0, 2)).notAskedYet).toBe(4)
  })
})

describe("outRefusal", () => {
  const repo = "/work/repo"
  const files = (dir: string) => [`${dir}/results.jsonl`, `${dir}/sheet.md`]
  it("takes a folder outside the repository without asking git", () => {
    expect(outRefusal(files("/tmp/run"), repo, () => false)).toBeNull()
    expect(outRefusal(files("/work/repository-2/run"), repo, () => false)).toBeNull() // not a prefix trap
  })
  it("refuses a folder inside the repository that git does not ignore", () => {
    expect(outRefusal(files("/work/repo/out"), repo, () => false)).toMatch(/ignore/)
  })
  it("refuses it when only one of the two files is ignored", () => {
    expect(outRefusal(files("/work/repo/out"), repo, (f) => f.endsWith("sheet.md"))).toMatch(/ignore/)
  })
  it("refuses it when only the first of the two files is ignored", () => {
    expect(outRefusal(files("/work/repo/out"), repo, (f) => f.endsWith("results.jsonl"))).toMatch(/sheet\.md/)
  })
  it("takes a folder inside the repository that git ignores", () => {
    expect(outRefusal(files("/work/repo/.superpowers/run"), repo, () => true)).toBeNull()
  })
})

describe("renderSheet", () => {
  const set = parseSet(
    raw([q("C1", true, { key_fact: "kf", pages: [{ course: "Course A", page: 4 }], trap: "tr" }), q("N1", false)]),
  )
  const passage = {
    course_id: "a",
    course: "Course A",
    file: "file.pdf",
    page: 4,
    start_seconds: null,
    text: "FULL PASSAGE\nsecond line",
  }
  const covered: AskResult = {
    ...line(
      "C1",
      200,
      {
        answer: {
          question: "question C1",
          covered: true,
          points: [{ text: "A point", courses: ["Course A"], sources: [] }],
          leftOut: 1,
          notChecked: 0,
          unreadFiles: 2,
        },
        problem: null,
      },
      0.0123,
    ),
    stored: {
      id: "row",
      question: "question C1",
      times_asked: 1,
      created_at: "",
      last_asked_at: "",
      answer: {
        lines: [{ text: "A point", cites: ["p1"], course_ids: ["a"] }],
        left_out: [{ text: "Dropped point", cites: ["p2"], reason: "no_support" }],
        unread_files: 2,
      },
    },
    passages: { p1: passage, p2: { ...passage, page: 7, text: "OTHER PASSAGE" } },
  }
  it("shows the expectation, what came back, every point with its full passage, and what was left out", () => {
    const sheet = renderSheet(set, [covered, line("N1", 502, { error: "Something went wrong" }, 0)])
    for (const part of [
      "C1",
      "kf",
      "tr",
      "A point",
      "FULL PASSAGE",
      "second line",
      "Course A",
      "file.pdf",
      "Dropped point",
      "no_support",
      "OTHER PASSAGE",
      "$0.0123",
    ]) {
      expect(sheet).toContain(part)
    }
    expect(sheet).toMatch(/error/i)
    expect(sheet).toContain("Something went wrong")
  })
  it("says when the question landed on an older gap, and when a cost was counted by guess", () => {
    const sheet = renderSheet(set, [{ ...covered, older_gap: true, cost_note: "counted as $0.18 for want of a cost" }])
    expect(sheet).toMatch(/older/i)
    expect(sheet).toContain("counted as $0.18")
  })
  it("says so when a cited passage is gone, and when nothing was stored", () => {
    const gone = { ...covered, passages: {} }
    expect(renderSheet(set, [gone])).toMatch(/not found/i)
    expect(renderSheet(set, [{ ...covered, stored: null }])).toMatch(/no stored/i)
  })
  it("does not show a stored row's passages under points that are not the ones that came back", () => {
    const other = {
      ...covered,
      stored: {
        ...covered.stored!,
        answer: { ...covered.stored!.answer, lines: [{ text: "Another", cites: ["p1"], course_ids: ["a"] }] },
      },
    }
    expect(renderSheet(set, [other])).toMatch(/does not fit/i)
  })
})

// ---- the order of an answer: the raw line, then the reads, then the full line

const fast = { tries: 3, pauseMs: 0 }
const answered = (over: Partial<Answered> = {}): Answered => ({
  id: "C1",
  at: "2026-12-19T11:00:00.000Z",
  status: 200,
  seconds: 5,
  body: answerBody(false),
  marks: { question: "m1", audit: "m2" },
  ...over,
})
const goodReads = (log: string[] = []): Reads => ({
  cost: async () => (log.push("cost"), 0.012),
  stored: async () => (log.push("stored"), { row: null, older: false }),
  passages: async () => (log.push("passages"), {}),
})
const row = {
  id: "r",
  question: "x",
  times_asked: 1,
  created_at: "",
  last_asked_at: "",
  answer: { lines: [], left_out: [], unread_files: 0 },
}

describe("recordAnswer", () => {
  it("writes the raw line before the first database read", async () => {
    const log: string[] = []
    const reads = { ...goodReads(log), stored: async () => (log.push("stored"), { row, older: false }) }
    await recordAnswer(answered(), reads, (l) => log.push(l.pending ? "append raw" : "append full"), fast)
    expect(log).toEqual(["append raw", "cost", "stored", "passages", "append full"])
  })

  it("keeps the answer when every read fails every time, with the guess and notes, and does not throw", async () => {
    const lines: AskResult[] = []
    const calls = { cost: 0, stored: 0 }
    const reads: Reads = {
      cost: async () => (calls.cost++, Promise.reject(new Error("fetch failed"))),
      stored: async () => (calls.stored++, Promise.reject(new Error("fetch failed"))),
      passages: async () => Promise.reject(new Error("fetch failed")),
    }
    const full = await recordAnswer(answered(), reads, (l) => lines.push(l), fast)
    expect(calls).toEqual({ cost: 3, stored: 3 }) // up to 3 tries each
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatchObject({ pending: true, status: 200, id: "C1" })
    expect(full).toMatchObject({ pending: false, cost_usd: GUESSED_COST_USD, stored: null })
    expect(full.cost_note).toMatch(/0\.18/)
    expect(full.notes?.join(" ")).toMatch(/audit row could not be read/)
    expect(full.notes?.join(" ")).toMatch(/stored row could not be read/)
    expect(isAnswer(full)).toBe(true)
  })

  it("tries each read 3 times unless told otherwise", () => {
    expect(DEFAULT_TRIES.tries).toBe(3)
  })

  it("notes the passages when only they cannot be read, and keeps the row and the cost", async () => {
    const reads: Reads = {
      ...goodReads(),
      stored: async () => ({ row, older: true }),
      passages: async () => Promise.reject(new Error("x")),
    }
    const full = await recordAnswer(answered(), reads, () => {}, fast)
    expect(full).toMatchObject({ cost_usd: 0.012, stored: row, older_gap: true, passages: {} })
    expect(full.notes).toEqual(["the passages could not be read, so they are not shown"])
  })

  it("uses a read that works on its third try", async () => {
    let n = 0
    const reads: Reads = { ...goodReads(), cost: async () => (++n < 3 ? Promise.reject(new Error("x")) : 0.02) }
    const full = await recordAnswer(answered(), reads, () => {}, fast)
    expect(n).toBe(3)
    expect(full).toMatchObject({ cost_usd: 0.02, cost_note: null })
    expect(full.notes).toEqual([])
  })

  it("counts the guess on the raw line, so that the total never falls short", async () => {
    const lines: AskResult[] = []
    await recordAnswer(answered(), goodReads(), (l) => lines.push(l), fast)
    expect(lines[0].cost_usd).toBe(GUESSED_COST_USD)
    expect(lines[1].cost_usd).toBe(0.012)
  })

  it("reads no cost for an answer that never reached the model, and none for a refused connection", async () => {
    const log: string[] = []
    const never = await recordAnswer(answered({ status: 409, body: { error: "x" } }), goodReads(log), () => {}, fast)
    expect(log).toEqual([])
    expect(never.cost_usd).toBe(0)
    const refused = await recordAnswer(
      answered({ status: null, not_sent: true, body: { error: "x" } }),
      goodReads(log),
      () => {},
      fast,
    )
    expect(log).toEqual([])
    expect(refused).toMatchObject({ cost_usd: 0, cost_note: null })
  })

  it("still counts $0.18 for a broken connection that was sent", async () => {
    const full = await recordAnswer(
      answered({ status: null, body: { error: "x" } }),
      { ...goodReads(), cost: async () => undefined },
      () => {},
      fast,
    )
    expect(full.cost_usd).toBe(GUESSED_COST_USD)
  })
})

describe("a process that stops between the raw line and the full one", () => {
  const raw = (): AskResult => ({
    ...line("C1", 200, answerBody(true), GUESSED_COST_USD),
    pending: true,
    marks: { question: "m1", audit: "m2" },
  })
  it("counts as asked, is pending, and counts the guess", () => {
    const lines = [raw()]
    expect(doneIds(lines).has("C1")).toBe(true)
    expect(pendingLines(lines)).toHaveLength(1)
    expect(startState(lines).spent).toBe(GUESSED_COST_USD)
  })
  it("is filled in by the next run from the saved marks, with no question asked, and the cost counts once", async () => {
    const lines = [raw()]
    const seen: unknown[] = []
    const reads = (m: unknown): Reads => ({ ...goodReads(), cost: async () => (seen.push(m), 0.012) })
    for (const p of pendingLines(lines)) await settle(p, reads(p.marks), (l) => lines.push(l), fast)
    expect(seen).toEqual([{ question: "m1", audit: "m2" }])
    expect(lines).toHaveLength(2)
    expect(pendingLines(lines)).toHaveLength(0)
    expect(collapse(lines)).toHaveLength(1)
    expect(startState(lines).spent).toBe(0.012)
    expect(doneIds(lines).has("C1")).toBe(true)
    const set = parseSet(raw_set())
    expect(summarise(set, lines).totalUsd).toBe(0.012)
  })
  it("is not 'NOT ASKED YET' on the sheet", () => {
    const sheet = renderSheet(parseSet(raw_set()), [raw()])
    expect(sheet).toMatch(/DETAILS COULD NOT BE READ/)
    expect(sheet).not.toContain("NOT ASKED YET")
  })
})

function raw_set() {
  return { business_id: BUSINESS, max_usd: 1, questions: [q("C1")] }
}

describe("collapse", () => {
  it("lets a later line with the same id and `at` replace the earlier, and keeps lines of the same id with another `at`", () => {
    const a = { ...line("C1", 502, { error: "x" }, 0.1), at: "t1" }
    const b = { ...line("C1", 200, answerBody(true), 0.2), at: "t2" }
    const a2 = { ...a, cost_usd: 0.3 }
    expect(collapse([a, b, a2])).toEqual([a2, b])
  })
})

describe("a stored row that does not fit the answer", () => {
  const set = parseSet(raw([q("C1")]))
  const base = (): AskResult => ({
    ...line("C1", 200, {
      answer: {
        question: "question C1",
        covered: true,
        points: [{ text: "P", courses: [] }],
        leftOut: 1,
        notChecked: 0,
        unreadFiles: 0,
      },
      problem: null,
    }),
    stored: {
      ...row,
      question: "question C1",
      answer: {
        lines: [{ text: "P", cites: ["p1"], course_ids: [] }],
        left_out: [{ text: "DROPPED", cites: ["p2"], reason: "no_support" }],
        unread_files: 0,
      },
    },
    passages: {
      p1: { course_id: "a", course: "A", file: "f", page: 1, start_seconds: null, text: "PASSAGE ONE" },
      p2: { course_id: "a", course: "A", file: "f", page: 2, start_seconds: null, text: "PASSAGE TWO" },
    },
  })
  it("shows its passages and its left-out lines when it fits", () => {
    const sheet = renderSheet(set, [base()])
    expect(sheet).toContain("PASSAGE ONE")
    expect(sheet).toContain("DROPPED")
    expect(sheet).not.toMatch(/does not fit/)
  })
  const shows = (r: AskResult) => {
    const sheet = renderSheet(set, [r])
    return { sheet, hidden: !sheet.includes("PASSAGE ONE") && !sheet.includes("DROPPED") && /does not fit/.test(sheet) }
  }
  it("shows neither when the number left out differs", () => {
    const r = base()
    r.stored!.answer.left_out = []
    expect(shows(r).hidden).toBe(true)
  })
  it("shows neither when the number not checked differs", () => {
    const r = base()
    r.stored!.answer.left_out.push({ text: "N", cites: [], reason: "not_checked" })
    expect(shows(r).hidden).toBe(true)
  })
  it("shows neither when the number of unread files differs", () => {
    const r = base()
    r.stored!.answer.unread_files = 3
    expect(shows(r).hidden).toBe(true)
  })
  it("shows neither when a new row has another question", () => {
    const r = base()
    r.stored!.question = "someone else's question"
    expect(shows(r).hidden).toBe(true)
  })
  it("takes another question on an older gap, whose question is the first one's", () => {
    const r = { ...base(), older_gap: true }
    r.stored!.question = "the first question"
    expect(shows(r).sheet).toContain("PASSAGE ONE")
  })
  it("holds an answer with no points to the same numbers and question", () => {
    const r = base()
    r.body = {
      answer: { question: "question C1", covered: false, points: [], leftOut: 0, notChecked: 0, unreadFiles: 0 },
      problem: null,
    }
    r.stored!.answer.lines = []
    r.stored!.answer.left_out = [{ text: "DROPPED", cites: ["p2"], reason: "no_support" }] // another not-covered row
    expect(shows(r).hidden).toBe(true)
  })
})

describe("the question that was asked", () => {
  it("says so on the sheet when the set's question is not the one that was asked", () => {
    const set = parseSet(raw([q("C1")]))
    const r = line("C1", 200, {
      answer: { question: "an older wording", covered: false, points: [], leftOut: 0, notChecked: 0, unreadFiles: 0 },
    })
    expect(renderSheet(set, [r])).toMatch(/ASKED[^\n]*an older wording/)
    const same = line("C1", 200, {
      answer: { question: "question   C1 ", covered: false, points: [], leftOut: 0, notChecked: 0, unreadFiles: 0 },
    })
    expect(renderSheet(set, [same])).not.toMatch(/was ASKED/)
  })
})

describe("a passage on the sheet", () => {
  const set = parseSet(raw([q("C1")]))
  const withText = (text: string): AskResult => ({
    ...line("C1", 200, {
      answer: {
        question: "question C1",
        covered: true,
        points: [{ text: "P", courses: [] }],
        leftOut: 0,
        notChecked: 0,
        unreadFiles: 0,
      },
    }),
    stored: {
      ...row,
      question: "question C1",
      answer: { lines: [{ text: "P", cites: ["p1"], course_ids: [] }], left_out: [], unread_files: 0 },
    },
    passages: { p1: { course_id: "a", course: "A", file: "f", page: 1, start_seconds: null, text } },
  })
  it("is in a fenced block, so that a line starting with > keeps its sign", () => {
    const sheet = renderSheet(set, [withText("> 90 degrees\n- a dash")])
    expect(sheet).toContain("```\n> 90 degrees\n- a dash\n```")
  })
  it("has a fence longer than any run of backticks inside", () => {
    const sheet = renderSheet(set, [withText("a ``` b and ````` c")])
    expect(sheet).toContain("``````\na ``` b and ````` c\n``````")
  })
})

describe("readArgs", () => {
  it("reads the options", () => {
    expect(readArgs(["--set", "a.json", "--out", "o", "--only", "C1, N2", "--spend"])).toEqual({
      set: "a.json",
      out: "o",
      only: ["C1", "N2"],
      spend: true,
    })
    expect(readArgs(["--set", "a", "--out", "o", "--only=T1"]).only).toEqual(["T1"])
    expect(readArgs(["--set", "a", "--out", "o"]).spend).toBe(false)
  })
  it("refuses an option it does not know, one without its value, and a loose word", () => {
    expect(() => readArgs(["--set", "a", "--out", "o", "--spnd"])).toThrow()
    expect(() => readArgs(["--set", "a", "--out", "o", "--only"])).toThrow()
    expect(() => readArgs(["--set", "a", "--out", "o", "--only", "--spend"])).toThrow()
    expect(() => readArgs(["--set", "a", "--out", "o", "C1"])).toThrow()
  })
})
