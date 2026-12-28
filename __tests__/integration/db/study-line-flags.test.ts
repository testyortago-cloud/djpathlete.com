// INTEGRATION TEST — opt-in: `npm run test:integration -- __tests__/integration/db/study-line-flags.test.ts`.
// Excluded from `npm test`.
//
// What only the database can say about migrations 00314 and 00315: that it makes the same key of a line as we do, that a
// flag and a topic's gap cannot sit in another business, and that a topic has one gap which no asked question is counted
// with. It makes topics and pages for two businesses and deletes them afterwards. No AI call is made.
//
// DEV CLONE ONLY: it refuses to start unless .env.local points at the clone.
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createServiceRoleClient } from "@/lib/supabase"
import { deleteStudyLineFlag, getStudyLineFlags, saveStudyLineFlag } from "@/lib/db/study-line-flags"
import { getStudyOutputContent } from "@/lib/db/study-outputs"
import {
  deleteStudyQuestion,
  hasStudyTopicGap,
  listStudyGaps,
  listStudyQuestions,
  recordStudyGap,
  setStudyGapStatus,
} from "@/lib/db/study-questions"
import { removeStudyTopic } from "@/lib/db/study-topics"

const CLONE_HOST = "anjvztjiokcgiyhobknq.supabase.co"
// Two existing test businesses on the clone (seeded tenants, not DJP).
const BIZ_A = "82d5b238-1653-4a04-9d2d-2f65e5a8c225"
const BIZ_B = "24516411-4cd7-46c0-a4e9-7f34c29e9112"

const host = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://none").hostname
if (host !== CLONE_HOST) throw new Error(`DEV CLONE ONLY: refusing, NEXT_PUBLIC_SUPABASE_URL points at ${host}`)

const PROBE = "P3.4 probe"
const supabase = createServiceRoleClient()

async function must(run: PromiseLike<{ data: unknown; error: { message: string } | null }>) {
  const { data, error } = await run
  if (error) throw new Error(error.message)
  return data as { id: string }
}
/** A topic with a finished page. `found` makes it a suggestion, which is never deleted by the app. */
async function topicPage(business_id: string, name: string, found = false) {
  const title = `${PROBE} ${name}`
  const topic = await must(
    supabase
      .from("study_topics")
      .insert({ business_id, title, status: "kept", course_ids: found ? [crypto.randomUUID()] : [] })
      .select("id")
      .single(),
  )
  const output = await must(
    supabase
      .from("study_outputs")
      .insert({ business_id, topic_id: topic.id, kind: "topic", status: "ready", run_token: crypto.randomUUID() })
      .select("id")
      .single(),
  )
  return { topicId: topic.id, outputId: output.id, title }
}
/** As generateTopic (functions/src/study/generate-topic.ts) writes it. */
const leaveGap = (business_id: string, { topicId, title }: { topicId: string; title: string }) =>
  supabase.from("study_questions").upsert(
    {
      business_id,
      topic_id: topicId,
      question: `${title}: when should I refer someone on?`,
      covered: false,
      answer: { lines: [], left_out: [], unread_files: 0 },
      gap_status: "open",
      times_asked: 0,
    },
    { onConflict: "topic_id", ignoreDuplicates: true },
  )
const gapOf = async (business: string, topicId: string) =>
  (await listStudyGaps(business)).find((g) => g.topic_id === topicId)

const clear = async () => {
  // Their pages, flags and gaps go with them.
  await must(
    supabase.from("study_topics").delete().in("business_id", [BIZ_A, BIZ_B]).like("title", `${PROBE}%`).select(),
  )
  await must(
    supabase.from("study_questions").delete().in("business_id", [BIZ_A, BIZ_B]).like("question", `${PROBE}%`).select(),
  )
}
let page: Awaited<ReturnType<typeof topicPage>>
beforeAll(async () => {
  await clear()
  page = await topicPage(BIZ_A, "one")
})
afterAll(clear)

describe("a flag (dev clone)", () => {
  const LINES = ["Hold it for 30 s.", "“Not” 90°, but 45° — naïve 🦵", "A long paragraph. ".repeat(400)]

  it("is one a line, its note can change, and it comes off again, whatever the line has in it", async () => {
    for (const line of LINES) await saveStudyLineFlag(BIZ_A, page.outputId, { line, note: null }, null)
    await saveStudyLineFlag(BIZ_A, page.outputId, { line: LINES[1], note: "Wrong side" }, null)
    expect((await getStudyLineFlags(BIZ_A, page.outputId))!.lines).toEqual({
      [LINES[0]]: null,
      [LINES[1]]: "Wrong side",
      [LINES[2]]: null,
    })
    // Another business sees none of it, and cannot take one off.
    expect((await getStudyLineFlags(BIZ_B, page.outputId))!.lines).toEqual({})
    await deleteStudyLineFlag(BIZ_B, page.outputId, LINES[1])
    expect(Object.keys((await getStudyLineFlags(BIZ_A, page.outputId))!.lines)).toHaveLength(3)
    for (const line of LINES) await deleteStudyLineFlag(BIZ_A, page.outputId, line)
    expect((await getStudyLineFlags(BIZ_A, page.outputId))!.lines).toEqual({})
  })

  it("cannot be put on another business's write-up", async () => {
    expect(await getStudyOutputContent(BIZ_A, page.outputId)).toEqual({ content: null })
    expect(await getStudyOutputContent(BIZ_B, page.outputId)).toBeNull()
    await expect(saveStudyLineFlag(BIZ_B, page.outputId, { line: LINES[0], note: null }, null)).rejects.toThrow(
      "study_line_flags_output_business_fkey",
    )
  })
})

describe("the gap a topic's page leaves (dev clone)", () => {
  it("is one a topic, on the list of gaps and not among the questions he asked, and stays dismissed", async () => {
    expect((await leaveGap(BIZ_A, page)).error).toBeNull()
    expect(await hasStudyTopicGap(BIZ_A, page.topicId)).toBe(true)
    expect(await hasStudyTopicGap(BIZ_B, page.topicId)).toBe(false)
    const gap = (await gapOf(BIZ_A, page.topicId))!
    expect(gap).toMatchObject({ times_asked: 0, gap_status: "open" })
    expect((await listStudyQuestions(BIZ_A)).map((q) => q.id)).not.toContain(gap.id)

    await setStudyGapStatus(BIZ_A, gap.id, "dismissed")
    expect((await leaveGap(BIZ_A, page)).error).toBeNull()
    expect(await gapOf(BIZ_A, page.topicId)).toMatchObject({ id: gap.id, gap_status: "dismissed" })
    expect(await hasStudyTopicGap(BIZ_A, page.topicId)).toBe(false)
    expect(await deleteStudyQuestion(BIZ_A, gap.id)).toBe(true)
  })

  it("is never counted as a question that was asked, and does not get in the way of one", async () => {
    await leaveGap(BIZ_A, page)
    const embedding = Array.from({ length: 384 }, (_, i) => (i === 381 ? 1 : 0))
    const asked = {
      asked_by: null,
      question: `${page.title}: when should I refer someone on?`,
      body_areas: [],
      course_ids: [],
      answer: { lines: [], left_out: [], unread_files: 0 },
      cost_usd: 0,
    }
    const first = await recordStudyGap(BIZ_A, asked, embedding)
    expect(first.id).not.toBe((await gapOf(BIZ_A, page.topicId))!.id)
    expect(await recordStudyGap(BIZ_A, asked, embedding)).toEqual({ id: first.id, times_asked: 2 })
    expect((await gapOf(BIZ_A, page.topicId))!.times_asked).toBe(0)
  })

  it("cannot sit under another business's topic, and one that was asked still needs its embedding", async () => {
    expect((await leaveGap(BIZ_B, await topicPage(BIZ_A, "two"))).error?.message).toContain(
      "study_questions_topic_business_fkey",
    )
    const { error } = await supabase.from("study_questions").insert({
      business_id: BIZ_A,
      question: `${PROBE} asked`,
      covered: false,
      answer: { lines: [], left_out: [], unread_files: 0 },
      gap_status: "open",
    })
    expect(error?.message).toContain("study_questions_gap_check")
  })

  it.each([
    ["typed", false],
    ["suggested", true],
  ])("goes with a %s topic that is removed", async (name, found) => {
    const own = await topicPage(BIZ_A, name, found)
    await leaveGap(BIZ_A, own)
    expect(await gapOf(BIZ_A, own.topicId)).toBeDefined()
    await removeStudyTopic(BIZ_A, own.topicId)
    expect(await gapOf(BIZ_A, own.topicId)).toBeUndefined()
  })
})
