// @vitest-environment node
import { describe, it, expect, expectTypeOf, vi, beforeEach } from "vitest"

type Row = Record<string, unknown>
const BIZ = "biz-1"
let passages: Row[] = []
let files: Row[] = []
const passagesMock = vi.fn()
const filesMock = vi.fn()
vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => ({}) }))
vi.mock("@/lib/db/study-chunks", () => ({
  listStudyTopicPassages: (_db: unknown, businessId: string) => passagesMock(businessId),
}))
vi.mock("@/lib/db/study-files", () => ({ listStudyFileSummaries: (businessId: string) => filesMock(businessId) }))

import * as theirs from "@/functions/src/study/find-topic-passages"
import { LINE_LIMITS, type TopicContent as TheirContent } from "@/functions/src/study/generate-topic"
import * as ours from "@/lib/study/topic-plan"
import { estimateTopic, loadTopicPlan, type TopicPlan } from "@/lib/study/topic-plan"

/** A course of `n` passages of `words` words, in one file. */
function add(course_id: string, n: number, words = 100, status = "ready") {
  const file_id = `f-${course_id}-${status}`
  files.push({ id: file_id, course_id, status })
  for (let i = 0; i < n; i++) {
    passages.push({
      id: `${file_id}-${i}`,
      course_id,
      file_id,
      position: i,
      text: "word ".repeat(words),
      body_areas: [],
    })
  }
}

beforeEach(() => {
  passages = []
  files = []
  passagesMock.mockImplementation(async () => passages)
  filesMock.mockImplementation(async () => files)
})

// tsc fails here, not this test, when the two sides stop being the same.
it("a finished page has the same shape on both sides", () => {
  expectTypeOf<ours.TopicContent>().toEqualTypeOf<TheirContent>()
})

describe("the limits are the writer's own", () => {
  it("shares, caps and lines", () => {
    for (const n of [1, 3, 4, 7, 10, 60]) expect(ours.titleShare(n)).toBe(theirs.titleShare(n))
    for (const k of ["EXTRA_SHARE", "MAX_TOPIC_PASSAGES", "ALWAYS_KEPT"] as const) expect(ours[k]).toBe(theirs[k])
    const { summary, hands_on, refer, agree, differ } = LINE_LIMITS
    expect(ours.FIRST_LINES).toBe(summary + hands_on + refer)
    expect(ours.SECOND_LINES).toBe(agree + 3 * differ)
  })

  it("the draft's hash is the same on both sides, whatever the order", () => {
    const courses = [
      { id: "b", source_hash: ours.topicCourseHash(["2", "1"]) },
      { id: "a", source_hash: ours.topicCourseHash(["3"]) },
    ]
    expect(ours.topicSourceHash(courses)).toBe(theirs.topicSourceHash([...courses].reverse()))
  })
})

describe("loadTopicPlan", () => {
  it("counts what is ready, course by course, and the files that are not", async () => {
    add("c1", 3)
    add("c2", 2, 50)
    add("c2", 9, 400, "processing")
    add("c3", 4, 400, "failed")
    const plan = await loadTopicPlan(BIZ)
    // c2's file is being read; c3's failed, so it is not waiting and is not "not read yet".
    expect(plan).toMatchObject({ passages: 5, chars: 2_000, unreadFiles: 1 })
    expect(plan.courses).toEqual([
      { id: "c1", source_hash: ours.topicCourseHash(["f-c1-ready-0", "f-c1-ready-1", "f-c1-ready-2"]) },
      { id: "c2", source_hash: ours.topicCourseHash(["f-c2-ready-0", "f-c2-ready-1"]) },
    ])
    expect(passagesMock).toHaveBeenCalledWith(BIZ)
    expect(filesMock).toHaveBeenCalledWith(BIZ)
  })

  it("has no course when nothing has been read", async () => {
    add("c1", 3, 100, "processing")
    expect((await loadTopicPlan(BIZ)).courses).toEqual([])
  })

  it.each([1, 2, 5, 12, 30])("is never under what the search can choose, with %i courses", async (n) => {
    for (let c = 0; c < n; c++) add(`c${c}`, 50, 100 + c)
    const plan = await loadTopicPlan(BIZ)
    const chars = new Map(passages.map((p) => [p.id as string, (p.text as string).length]))
    // The worst a search can do: each of the three finds other passages, and the longest ones.
    const found = Array.from({ length: n }, (_, c) => {
      const ids = passages.filter((p) => p.course_id === `c${c}`).map((p) => p.id as string)
      const hits = (from: number) => ids.slice(from, from + 20).map((id) => ({ id, score: c + 1 }))
      return [hits(0), hits(20), hits(30)]
    })
    const chosen = theirs.choosePassages(found)
    expect(chosen.size).toBeLessThanOrEqual(plan.passages)
    expect([...chosen].reduce((sum, id) => sum + chars.get(id)!, 0)).toBeLessThanOrEqual(plan.chars)
  })
})

describe("estimateTopic", () => {
  const courses = ["a", "b"].map((id) => ({ id, source_hash: `h-${id}` }))
  const plan: TopicPlan = { courses, passages: 80, chars: 63_000, unreadFiles: 0 }
  const draft = { source_hash: ours.topicSourceHash(courses), passage_ids: [], sections: [], dropped: 0 }

  // Each call reads 2,000 + 30,000 + 2,000 tokens at $2 a million, and writes 3,000 and 75 a line at $10.
  const FIRST = 0.068 + 0.0705
  const SECOND = 0.068 + 0.051
  // 82 lines, the second call's 28 looked at twice: 110 x 750 tokens of passages x $2/M, and 110 x 0.0009.
  const CHECKS = 0.165 + 0.099

  it("counts both calls and the checks", () => {
    expect(estimateTopic(plan, null)).toEqual({
      usd: expect.closeTo(FIRST + SECOND + CHECKS, 10),
      label: "up to about $0.53",
    })
  })
  it("one course has no second call", () => {
    expect(estimateTopic({ ...plan, courses: courses.slice(0, 1) }, null).usd).toBeCloseTo(FIRST + CHECKS, 10)
  })
  it("carrying on counts the second call only, unless a course has changed since", () => {
    expect(estimateTopic(plan, draft).usd).toBeCloseTo(SECOND + CHECKS, 10)
    expect(estimateTopic(plan, { ...draft, source_hash: "old" }).usd).toBeCloseTo(FIRST + SECOND + CHECKS, 10)
  })
})
