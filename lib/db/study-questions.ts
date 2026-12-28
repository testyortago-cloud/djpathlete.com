// lib/db/study-questions.ts — questions asked of the courses, with their answers, and the gaps they show (migration 00311),
// and the gaps that a topic's page left (00315), which functions/src/study/generate-topic.ts writes.
// Tenant-scoped like study-courses.ts.
import { createServiceRoleClient } from "@/lib/supabase"
import type { StudyBodyArea } from "@/lib/study/body-areas"
import type { DropReason } from "@/lib/study/citations"
import type { TopicLine } from "@/lib/study/topic-plan"

export interface StudyAnswer {
  /** What is shown. None: the courses do not cover it. */
  lines: TopicLine[]
  /**
   * What was written and paid for, and why it is not shown: "not_checked" when the check of it went wrong. Never leaves
   * the server; only how many there are does.
   */
  left_out: { text: string; cites: string[]; reason: DropReason | "not_checked" }[]
  /** How many of the files it was asked of had not been read. */
  unread_files: number
}

export interface AskedQuestion {
  asked_by: string | null
  question: string
  body_areas: StudyBodyArea[]
  course_ids: string[]
  answer: StudyAnswer
  cost_usd: number
}

export type GapStatus = "open" | "dismissed" | "drafted"

/** One that was kept, as far as it is shown. */
export interface StoredQuestion extends Pick<AskedQuestion, "question" | "body_areas" | "course_ids" | "answer"> {
  id: string
  times_asked: number
  last_asked_at: string
  /** Null for a question that shows no gap. */
  gap_status: GapStatus | null
}

/** A question that no course covers, as far as it is shown. */
export interface StudyGap {
  id: string
  question: string
  /** The topic whose page could not answer it. Null for one that was asked. */
  topic_id: string | null
  /** 0 for one that a topic's page left. */
  times_asked: number
  created_at: string
  last_asked_at: string
  gap_status: GapStatus
}

function getClient() {
  return createServiceRoleClient()
}

function fail(op: string, error: { code?: string; message?: string }): never {
  throw new Error(`${op} failed (${error.code}): ${error.message}`)
}

/**
 * Keeps a question that shows no gap: an answered one, one asked of only some courses or body areas, or one that a file
 * still being read may answer.
 */
export async function saveStudyQuestion(businessId: string, asked: AskedQuestion): Promise<void> {
  const { error } = await getClient()
    .from("study_questions")
    .insert({ ...asked, business_id: businessId, covered: asked.answer.lines.length > 0 })
  if (error) fail("saveStudyQuestion", error)
}

/**
 * Keeps a question that was asked of all the courses and that none of them covers. When nearly the same question is an
 * open gap already, that one is counted once more instead, and has the latest answer.
 */
export async function recordStudyGap(
  businessId: string,
  { asked_by, question, answer, cost_usd }: AskedQuestion,
  embedding: number[],
): Promise<{ id: string; times_asked: number }> {
  const { data, error } = await getClient().rpc("record_study_gap", {
    p_business_id: businessId,
    p_asked_by: asked_by,
    p_question: question,
    p_answer: answer,
    p_cost_usd: cost_usd,
    p_embedding: JSON.stringify(embedding),
  })
  if (error) fail("recordStudyGap", error)
  return (data as { id: string; times_asked: number }[])[0]
}

/** The last 20 of a business, the last asked first. Not the embedding: it is long, and only record_study_gap needs it. */
export async function listStudyQuestions(businessId: string): Promise<StoredQuestion[]> {
  const { data, error } = await getClient()
    .from("study_questions")
    .select("id, question, body_areas, course_ids, answer, times_asked, last_asked_at, gap_status")
    .eq("business_id", businessId)
    .is("topic_id", null)
    .order("last_asked_at", { ascending: false })
    .limit(20)
  if (error) fail("listStudyQuestions", error)
  return (data ?? []) as StoredQuestion[]
}

const PAGE = 1000 // PostgREST's default max_rows: a single read past this is cut short without an error.

/** Every gap of a business, the dismissed ones too: the most asked first, then the last asked. */
export async function listStudyGaps(businessId: string): Promise<StudyGap[]> {
  const out: StudyGap[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await getClient()
      .from("study_questions")
      .select("id, question, topic_id, times_asked, created_at, last_asked_at, gap_status")
      .eq("business_id", businessId)
      .not("gap_status", "is", null)
      .order("times_asked", { ascending: false })
      .order("last_asked_at", { ascending: false })
      .order("id")
      .range(from, from + PAGE - 1)
    if (error) fail("listStudyGaps", error)
    const rows = (data ?? []) as StudyGap[]
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
}

export async function countOpenStudyGaps(businessId: string): Promise<number> {
  const { count, error } = await getClient()
    .from("study_questions")
    .select("id", { count: "exact", head: true })
    .eq("business_id", businessId)
    .eq("gap_status", "open")
  if (error) fail("countOpenStudyGaps", error)
  return count ?? 0
}

/** Which status each one may follow when he changes it. Never null, so a question that shows no gap is not made one. */
const FOLLOWS = { dismissed: ["open", "drafted"], open: ["dismissed"], drafted: ["dismissed"] }
/** The ones that a post can be started from. */
const ON_THE_LIST = ["open", "drafted"]

/** Dismisses a gap, or puts it back on the list as it was. Null when there is no such gap in this business, or not in that status. */
export async function setStudyGapStatus(
  businessId: string,
  id: string,
  status: keyof typeof FOLLOWS,
): Promise<{ id: string } | null> {
  const { data, error } = await getClient()
    .from("study_questions")
    .update({ gap_status: status })
    .eq("business_id", businessId)
    .eq("id", id)
    .in("gap_status", FOLLOWS[status])
    .select("id")
    .maybeSingle()
  if (error) fail("setStudyGapStatus", error)
  return data as { id: string } | null
}

/** Null when there is no such gap in this business, or it is dismissed. */
export async function getStudyGapQuestion(businessId: string, id: string): Promise<string | null> {
  const { data, error } = await getClient()
    .from("study_questions")
    .select("question")
    .eq("business_id", businessId)
    .eq("id", id)
    .in("gap_status", ON_THE_LIST)
    .maybeSingle()
  if (error) fail("getStudyGapQuestion", error)
  return (data as { question: string } | null)?.question ?? null
}

/** Whether a topic's page has left a gap that is on the list. */
export async function hasStudyTopicGap(businessId: string, topicId: string): Promise<boolean> {
  const { data, error } = await getClient()
    .from("study_questions")
    .select("id")
    .eq("business_id", businessId)
    .eq("topic_id", topicId)
    .in("gap_status", ON_THE_LIST)
    .maybeSingle()
  if (error) fail("hasStudyTopicGap", error)
  return data !== null
}

/** A post has been started from this gap. One that was dismissed in the meantime stays dismissed. */
export async function markStudyGapDrafted(businessId: string, id: string): Promise<void> {
  const { error } = await getClient()
    .from("study_questions")
    .update({ gap_status: "drafted" })
    .eq("business_id", businessId)
    .eq("id", id)
    .in("gap_status", ON_THE_LIST)
  if (error) fail("markStudyGapDrafted", error)
}

/**
 * Deletes one question with its answer. A gap is the same row, so it leaves the gap list too. No table points at
 * study_questions (00311). False when there is no such question in this business.
 */
export async function deleteStudyQuestion(businessId: string, id: string): Promise<boolean> {
  const { data, error } = await getClient()
    .from("study_questions")
    .delete()
    .eq("business_id", businessId)
    .eq("id", id)
    .select("id")
  if (error) fail("deleteStudyQuestion", error)
  return ((data ?? []) as { id: string }[]).length > 0
}
