// @vitest-environment node
// What each call sends. The rules in SQL are tested on the dev clone: __tests__/integration/db/study-questions.test.ts.
import { it, expect, vi, beforeEach } from "vitest"
import { createStudyRecorder, expectAllScoped, firstArg, hasOp, type Reply } from "../../helpers/study-recorder"

const rpc = vi.fn()
let reply: Reply
let queries: ReturnType<typeof createStudyRecorder>["queries"]
vi.mock("@/lib/supabase", () => ({
  createServiceRoleClient: () => {
    const rec = createStudyRecorder(() => reply)
    queries = rec.queries
    return { ...rec.client, rpc }
  },
}))

import { listStudyQuestions, recordStudyGap, saveStudyQuestion, type AskedQuestion } from "@/lib/db/study-questions"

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
  expect(String(firstArg(queries[0], "select")).split(", ").sort()).toEqual([
    "answer",
    "body_areas",
    "course_ids",
    "id",
    "last_asked_at",
    "question",
    "times_asked",
  ])
})

it("throws when one fails", async () => {
  reply = { data: null, error: { code: "23514", message: "nope" } }
  rpc.mockResolvedValue(reply)
  await expect(saveStudyQuestion(BIZ, asked)).rejects.toThrow("saveStudyQuestion failed (23514): nope")
  await expect(listStudyQuestions(BIZ)).rejects.toThrow("listStudyQuestions failed (23514): nope")
  await expect(recordStudyGap(BIZ, asked, [1])).rejects.toThrow("recordStudyGap failed (23514): nope")
})
