// @vitest-environment node
// What each call sends. The rules in SQL are tested on the dev clone: __tests__/integration/db/study-questions.test.ts.
import { it, expect, vi, beforeEach } from "vitest"
import {
  createStudyRecorder,
  expectAllScoped,
  firstArg,
  hasOp,
  type RecordedQuery,
  type Reply,
} from "../../helpers/study-recorder"

const rpc = vi.fn()
let reply: Reply | ((q: RecordedQuery) => Reply)
let queries: ReturnType<typeof createStudyRecorder>["queries"]
vi.mock("@/lib/supabase", () => ({
  createServiceRoleClient: () => {
    const rec = createStudyRecorder((q) => (typeof reply === "function" ? reply(q) : reply))
    queries = rec.queries
    return { ...rec.client, rpc }
  },
}))

import {
  countOpenStudyGaps,
  deleteStudyQuestion,
  getStudyGapQuestion,
  hasStudyTopicGap,
  listStudyGaps,
  listStudyQuestions,
  markStudyGapDrafted,
  recordStudyGap,
  saveStudyQuestion,
  setStudyGapStatus,
  type AskedQuestion,
} from "@/lib/db/study-questions"

const BIZ = "11111111-1111-1111-1111-111111111111"
const line = { text: "Hold it.", cites: ["p1"], course_ids: ["c1"] }
const asked: AskedQuestion = {
  asked_by: "u1",
  question: "How long?",
  body_areas: ["knee"],
  course_ids: [],
  answer: { lines: [line], left_out: [], unread_files: 1 },
  cost_usd: 0.02,
}

beforeEach(() => {
  vi.resetAllMocks()
  reply = { data: null, error: null }
})

it("saves a question for its business, as covered only when a line is left", async () => {
  await saveStudyQuestion(BIZ, asked)
  expect(queries.map((q) => q.table)).toEqual(["study_questions"])
  expect(firstArg(queries[0], "insert")).toEqual({ ...asked, business_id: BIZ, covered: true })
  await saveStudyQuestion(BIZ, { ...asked, answer: { lines: [], left_out: [], unread_files: 0 } })
  expect(firstArg(queries[0], "insert")).toMatchObject({ covered: false })
})

it("records a gap for its business, and answers which one and how often", async () => {
  rpc.mockResolvedValue({ data: [{ id: "q1", times_asked: 2 }], error: null })
  expect(await recordStudyGap(BIZ, asked, [0.1, 0.2])).toEqual({ id: "q1", times_asked: 2 })
  expect(rpc).toHaveBeenCalledWith("record_study_gap", {
    p_business_id: BIZ,
    p_asked_by: "u1",
    p_question: "How long?",
    p_answer: asked.answer,
    p_cost_usd: 0.02,
    p_embedding: "[0.1,0.2]",
  })
})

it("lists the last 20 of its business, the last asked first, and never reads the embedding or the cost", async () => {
  reply = { data: [{ id: "q1" }], error: null }
  expect(await listStudyQuestions(BIZ)).toEqual([{ id: "q1" }])
  expect(queries.map((q) => q.table)).toEqual(["study_questions"])
  expectAllScoped(queries, BIZ)
  expect(hasOp(queries[0], "order", "last_asked_at", { ascending: false })).toBe(true)
  expect(hasOp(queries[0], "limit", 20)).toBe(true)
  // Nobody asked the one that a topic's page left.
  expect(hasOp(queries[0], "is", "topic_id", null)).toBe(true)
  expect(String(firstArg(queries[0], "select")).split(", ").sort()).toEqual([
    "answer",
    "body_areas",
    "course_ids",
    "gap_status",
    "id",
    "last_asked_at",
    "question",
    "times_asked",
  ])
})

it("lists the gaps of its business in any status, the most asked first, with only what is shown", async () => {
  reply = { data: [{ id: "g1" }], error: null }
  expect(await listStudyGaps(BIZ)).toEqual([{ id: "g1" }])
  expect(queries.map((q) => q.table)).toEqual(["study_questions"])
  expectAllScoped(queries, BIZ)
  expect(hasOp(queries[0], "not", "gap_status", "is", null)).toBe(true)
  expect(queries[0].ops.filter(([method]) => method === "order").map(([, args]) => args)).toEqual([
    ["times_asked", { ascending: false }],
    ["last_asked_at", { ascending: false }],
    ["id"],
  ])
  expect(String(firstArg(queries[0], "select")).split(", ").sort()).toEqual([
    "created_at",
    "gap_status",
    "id",
    "last_asked_at",
    "question",
    "times_asked",
    "topic_id",
  ])
})

it.each([
  [{ id: "g1" }, true],
  [null, false],
])("says whether a topic's page has a gap on the list of its business, not a dismissed one", async (data, there) => {
  reply = { data, error: null }
  expect(await hasStudyTopicGap(BIZ, "t1")).toBe(there)
  expect(queries.map((q) => q.table)).toEqual(["study_questions"])
  expectAllScoped(queries, BIZ)
  expect(hasOp(queries[0], "eq", "topic_id", "t1")).toBe(true)
  expect(hasOp(queries[0], "in", "gap_status", ["open", "drafted"])).toBe(true)
})

it("lists every gap past the 1000 rows of one answer, each page of its business", async () => {
  const asked: RecordedQuery[] = []
  reply = (q) => {
    asked.push(q)
    const from = Number(firstArg(q, "range") ?? 0)
    return { data: Array.from({ length: from ? 3 : 1000 }, (_, i) => ({ id: `g${from + i}` })), error: null }
  }
  expect((await listStudyGaps(BIZ)).map((g) => g.id)).toEqual(Array.from({ length: 1003 }, (_, i) => `g${i}`))
  expect(asked.map((q) => q.ops.find(([method]) => method === "range")?.[1])).toEqual([
    [0, 999],
    [1000, 1999],
  ])
  expectAllScoped(asked, BIZ)
})

it("counts the open gaps of its business, and reads no rows for it", async () => {
  reply = { data: null, error: null, count: 3 }
  expect(await countOpenStudyGaps(BIZ)).toBe(3)
  expect(queries.map((q) => q.table)).toEqual(["study_questions"])
  expectAllScoped(queries, BIZ)
  expect(hasOp(queries[0], "eq", "gap_status", "open")).toBe(true)
  expect(hasOp(queries[0], "select", "id", { count: "exact", head: true })).toBe(true)
})

it.each([
  ["dismissed", ["open", "drafted"]],
  ["open", ["dismissed"]],
  ["drafted", ["dismissed"]],
] as const)("makes a gap of its business %s only from %j, and changes nothing else of it", async (status, from) => {
  reply = { data: { id: "g1" }, error: null }
  expect(await setStudyGapStatus(BIZ, "g1", status)).toEqual({ id: "g1" })
  expect(queries.map((q) => q.table)).toEqual(["study_questions"])
  expectAllScoped(queries, BIZ)
  expect(firstArg(queries[0], "update")).toEqual({ gap_status: status })
  expect(hasOp(queries[0], "eq", "id", "g1")).toBe(true)
  expect(hasOp(queries[0], "in", "gap_status", from)).toBe(true)
})

it("answers null when no row fits the change", async () => {
  expect(await setStudyGapStatus(BIZ, "g1", "open")).toBeNull()
})

it("reads the question of a gap of its business that is left to study or has a post started", async () => {
  reply = { data: { question: "How long?" }, error: null }
  expect(await getStudyGapQuestion(BIZ, "g1")).toBe("How long?")
  expect(queries.map((q) => q.table)).toEqual(["study_questions"])
  expectAllScoped(queries, BIZ)
  expect(firstArg(queries[0], "select")).toBe("question")
  expect(hasOp(queries[0], "eq", "id", "g1")).toBe(true)
  expect(hasOp(queries[0], "in", "gap_status", ["open", "drafted"])).toBe(true)
  reply = { data: null, error: null }
  expect(await getStudyGapQuestion(BIZ, "g1")).toBeNull()
})

it("marks such a gap as having a post started, also one that has it already, and never a dismissed one", async () => {
  await markStudyGapDrafted(BIZ, "g1")
  expect(queries.map((q) => q.table)).toEqual(["study_questions"])
  expectAllScoped(queries, BIZ)
  expect(firstArg(queries[0], "update")).toEqual({ gap_status: "drafted" })
  expect(hasOp(queries[0], "eq", "id", "g1")).toBe(true)
  expect(hasOp(queries[0], "in", "gap_status", ["open", "drafted"])).toBe(true)
})

it("throws when one fails", async () => {
  reply = { data: null, error: { code: "23514", message: "nope" } }
  rpc.mockResolvedValue(reply)
  await expect(saveStudyQuestion(BIZ, asked)).rejects.toThrow("saveStudyQuestion failed (23514): nope")
  await expect(listStudyQuestions(BIZ)).rejects.toThrow("listStudyQuestions failed (23514): nope")
  await expect(recordStudyGap(BIZ, asked, [1])).rejects.toThrow("recordStudyGap failed (23514): nope")
  await expect(listStudyGaps(BIZ)).rejects.toThrow("listStudyGaps failed (23514): nope")
  await expect(countOpenStudyGaps(BIZ)).rejects.toThrow("countOpenStudyGaps failed (23514): nope")
  await expect(setStudyGapStatus(BIZ, "g1", "open")).rejects.toThrow("setStudyGapStatus failed (23514): nope")
  await expect(getStudyGapQuestion(BIZ, "g1")).rejects.toThrow("getStudyGapQuestion failed (23514): nope")
  await expect(hasStudyTopicGap(BIZ, "t1")).rejects.toThrow("hasStudyTopicGap failed (23514): nope")
  await expect(markStudyGapDrafted(BIZ, "g1")).rejects.toThrow("markStudyGapDrafted failed (23514): nope")
})

// A gap is the same row, so this takes it off both lists. No table points at study_questions.
it("deletes one question of its business by id, and says whether there was one", async () => {
  reply = { data: [{ id: "q1" }], error: null }
  expect(await deleteStudyQuestion(BIZ, "q1")).toBe(true)
  expect(queries.map((q) => q.table)).toEqual(["study_questions"])
  expectAllScoped(queries, BIZ)
  expect(hasOp(queries[0], "delete")).toBe(true)
  expect(hasOp(queries[0], "eq", "id", "q1")).toBe(true)
  reply = { data: [], error: null }
  expect(await deleteStudyQuestion(BIZ, "q1")).toBe(false)
})
