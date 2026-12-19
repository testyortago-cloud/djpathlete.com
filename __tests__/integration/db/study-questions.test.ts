// INTEGRATION TEST — opt-in: `npm run test:integration -- __tests__/integration/db/study-questions.test.ts`.
// Excluded from `npm test`.
//
// The rules of migration 00311 that live in SQL: which open gap record_study_gap counts a question with, and what a
// question may be. It runs the real function through the real PostgREST, as the app does, writes questions for two
// businesses and deletes them afterwards. Vectors are built here: no AI call is made.
//
// DEV CLONE ONLY: it refuses to start unless .env.local points at the clone.
import { describe, it, expect, afterEach } from "vitest"
import { createServiceRoleClient } from "@/lib/supabase"
import { listStudyQuestions, recordStudyGap, saveStudyQuestion, type AskedQuestion } from "@/lib/db/study-questions"

const CLONE_HOST = "anjvztjiokcgiyhobknq.supabase.co"
// Two existing test businesses on the clone (seeded tenants, not DJP).
const BIZ_A = "82d5b238-1653-4a04-9d2d-2f65e5a8c225"
const BIZ_B = "24516411-4cd7-46c0-a4e9-7f34c29e9112"

const host = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://none").hostname
if (host !== CLONE_HOST) throw new Error(`DEV CLONE ONLY: refusing, NEXT_PUBLIC_SUPABASE_URL points at ${host}`)

const PROBE = "P6.1 probe"
const supabase = createServiceRoleClient()

/** A 384-dim vector at this angle from the first one, in a plane no real question is near. Similarity is the cosine. */
const at = (degrees: number) => {
  const v = Array.from({ length: 384 }, () => 0)
  v[382] = Math.cos((degrees * Math.PI) / 180)
  v[383] = Math.sin((degrees * Math.PI) / 180)
  return v
}
const asked = (question: string, more: Partial<AskedQuestion> = {}): AskedQuestion => ({
  asked_by: null,
  question: `${PROBE} ${question}`,
  body_areas: [],
  course_ids: [],
  answer: { lines: [], left_out: [{ text: question, cites: [], reason: "unsupported" }], unread_files: 0 },
  cost_usd: 0.01,
  ...more,
})
const rowOf = async (id: string) => {
  const { data, error } = await supabase.from("study_questions").select("*").eq("id", id).single()
  if (error) throw new Error(error.message)
  return data
}

afterEach(async () => {
  await supabase.from("study_questions").delete().in("business_id", [BIZ_A, BIZ_B]).like("question", `${PROBE}%`)
  const left = await supabase.from("study_questions").select("id").like("question", `${PROBE}%`)
  expect(left.data).toEqual([])
})

describe("record_study_gap (dev clone)", () => {
  it("counts a near-same question with the open gap: its cost is added, and its day and its answer are the latest", async () => {
    const first = await recordStudyGap(BIZ_A, asked("one"), at(0))
    expect(first.times_asked).toBe(1)
    const before = await rowOf(first.id)
    expect(before).toMatchObject({ business_id: BIZ_A, covered: false, gap_status: "open", body_areas: [] })

    // 20 degrees apart: similarity 0.94.
    const two = asked("two", { cost_usd: 0.02 })
    two.answer.unread_files = 3
    expect(await recordStudyGap(BIZ_A, two, at(20))).toEqual({ id: first.id, times_asked: 2 })
    const after = await rowOf(first.id)
    expect(after).toMatchObject({ question: `${PROBE} one`, times_asked: 2, created_at: before.created_at })
    expect(Number(after.cost_usd)).toBeCloseTo(0.03, 10)
    expect(Date.parse(after.last_asked_at)).toBeGreaterThan(Date.parse(before.last_asked_at))
    expect(after.answer).toEqual(two.answer)
  })

  it("makes a new gap of a different question", async () => {
    const first = await recordStudyGap(BIZ_A, asked("one"), at(0))
    // 30 degrees apart: similarity 0.87.
    const other = await recordStudyGap(BIZ_A, asked("other"), at(30))
    expect(other).toMatchObject({ times_asked: 1 })
    expect(other.id).not.toBe(first.id)
    expect((await rowOf(first.id)).times_asked).toBe(1)
  })

  it("counts with the nearest of two that are near enough", async () => {
    await recordStudyGap(BIZ_A, asked("far"), at(0))
    const near = await recordStudyGap(BIZ_A, asked("near"), at(30))
    expect(await recordStudyGap(BIZ_A, asked("again"), at(18))).toEqual({ id: near.id, times_asked: 2 })
  })

  it.each(["dismissed", "drafted"])("never adds to a %s one", async (gap_status) => {
    const first = await recordStudyGap(BIZ_A, asked("one"), at(0))
    const { error } = await supabase.from("study_questions").update({ gap_status }).eq("id", first.id)
    expect(error).toBeNull()
    const again = await recordStudyGap(BIZ_A, asked("one"), at(0))
    expect(again).toMatchObject({ times_asked: 1 })
    expect(again.id).not.toBe(first.id)
    expect(await rowOf(first.id)).toMatchObject({ gap_status, times_asked: 1 })
  })

  it("never touches another business's gap, even for the very same question", async () => {
    const theirs = await recordStudyGap(BIZ_B, asked("same"), at(0))
    const before = await rowOf(theirs.id)
    const ours = await recordStudyGap(BIZ_A, asked("same"), at(0))
    expect(ours).toMatchObject({ times_asked: 1 })
    expect(await rowOf(ours.id)).toMatchObject({ business_id: BIZ_A })
    expect(await rowOf(theirs.id)).toEqual(before)
  })
})

describe("study_questions (dev clone)", () => {
  it("lists one business's questions, the last asked first, without the embedding", async () => {
    const gap = await recordStudyGap(BIZ_A, asked("gap"), at(0))
    await saveStudyQuestion(BIZ_A, asked("one area", { body_areas: ["knee"] }))
    const theirs = await recordStudyGap(BIZ_B, asked("theirs"), at(0))
    // Asked again, so it is the last one now.
    await recordStudyGap(BIZ_A, asked("gap"), at(0))

    const ours = await listStudyQuestions(BIZ_A)
    expect(ours.slice(0, 2)).toMatchObject([
      { id: gap.id, question: `${PROBE} gap`, times_asked: 2, body_areas: [] },
      { question: `${PROBE} one area`, times_asked: 1, body_areas: ["knee"] },
    ])
    expect(ours[0]).not.toHaveProperty("embedding")
    expect(ours.map((q) => q.id)).not.toContain(theirs.id)
    expect((await listStudyQuestions(BIZ_B))[0].id).toBe(theirs.id)
  })

  it("keeps an answered question, and one asked of one area, neither of them as a gap", async () => {
    const lines = [{ text: "Hold it.", cites: ["p1"], course_ids: ["c1"] }]
    await saveStudyQuestion(BIZ_A, asked("answered", { answer: { lines, left_out: [], unread_files: 0 } }))
    await saveStudyQuestion(BIZ_A, asked("filtered", { body_areas: ["knee"] }))
    const { data } = await supabase
      .from("study_questions")
      .select("question, covered, gap_status, embedding, times_asked, answer")
      .eq("business_id", BIZ_A)
      .like("question", `${PROBE}%`)
      .order("question")
    const none = { gap_status: null, embedding: null, times_asked: 1 }
    expect(data).toMatchObject([
      { question: `${PROBE} answered`, covered: true, ...none, answer: { lines, left_out: [], unread_files: 0 } },
      { question: `${PROBE} filtered`, covered: false, ...none },
    ])
  })

  it.each([
    ["a gap that is covered", { covered: true, gap_status: "open", embedding: JSON.stringify(at(0)) }],
    ["a gap with no embedding", { covered: false, gap_status: "open" }],
    ["an unknown gap status", { covered: false, gap_status: "new", embedding: JSON.stringify(at(0)) }],
    ["an unknown body area", { covered: false, body_areas: ["calf"] }],
    ["a question over 500 characters", { covered: false, question: PROBE + "a".repeat(500) }],
  ])("refuses %s", async (_what, row) => {
    const { error } = await supabase
      .from("study_questions")
      .insert({ business_id: BIZ_A, question: PROBE, answer: { lines: [], left_out: [] }, ...row })
    expect(error?.code).toBe("23514")
  })
})
