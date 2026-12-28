// lib/db/study-topics.ts — Study topics (migration 00308): suggested from the courses, or typed in. Tenant-scoped like
// study-courses.ts. Titles arrive already cleaned (cleanTitle in lib/study/topics.ts).
import { createServiceRoleClient } from "@/lib/supabase"
import type { StudyBodyArea } from "@/lib/study/body-areas"
import type { SuggestedTopic } from "@/lib/study/suggest-topics"
import { titleKey } from "@/lib/study/topics"
import type { StudyTopicCreateInput } from "@/lib/validators/study"

export interface StudyTopic {
  id: string
  business_id: string
  title: string
  /** Null for no one area: "General". */
  body_area: StudyBodyArea | null
  /** A dismissed topic stays, so that it is never suggested again. The page leaves it out. */
  status: "suggested" | "kept" | "dismissed"
  /** Where a suggestion was found; may name a course deleted since. Empty on a typed topic, and only there. */
  course_ids: string[]
  created_by: string | null
  created_at: string
  updated_at: string
}

/** The title is already there: the unique index on (business_id, lower(title)). */
const TITLE_TAKEN = "23505"

function getClient() {
  return createServiceRoleClient()
}

function fail(op: string, error: { code?: string; message?: string }): never {
  throw new Error(`${op} failed (${error.code}): ${error.message}`)
}

/** Every topic, the dismissed ones too. */
export async function listStudyTopics(businessId: string): Promise<StudyTopic[]> {
  const PAGE = 1000 // PostgREST answers 1000 rows at most
  const out: StudyTopic[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await getClient()
      .from("study_topics")
      .select("*")
      .eq("business_id", businessId)
      .order("id")
      .range(from, from + PAGE - 1)
    if (error) fail("listStudyTopics", error)
    const rows = (data ?? []) as StudyTopic[]
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
}

/** In any status. Null when the topic is not in this business. */
export async function getStudyTopic(businessId: string, id: string): Promise<StudyTopic | null> {
  const { data, error } = await getClient()
    .from("study_topics")
    .select("*")
    .eq("business_id", businessId)
    .eq("id", id)
    .maybeSingle()
  if (error) fail("getStudyTopic", error)
  return (data as StudyTopic | null) ?? null
}

/**
 * Answers how many were saved and how many could not be: one that fails does not lose the others. One that is there by
 * now (two runs at once) is left as it is, and is in neither number.
 */
export async function saveSuggestedTopics(
  businessId: string,
  topics: SuggestedTopic[],
  createdBy: string,
): Promise<{ saved: number; failed: number }> {
  const db = getClient()
  const AT_ONCE = 10
  let saved = 0
  const errors: unknown[] = []
  for (let from = 0; from < topics.length; from += AT_ONCE) {
    // One insert each: in a single insert, one title that is already there would refuse them all.
    const results = await Promise.allSettled(
      topics.slice(from, from + AT_ONCE).map(async (topic) => {
        const { error } = await db
          .from("study_topics")
          .insert({ ...topic, business_id: businessId, status: "suggested", created_by: createdBy })
        if (error && error.code !== TITLE_TAKEN) fail("saveSuggestedTopics", error)
        return !error
      }),
    )
    for (const r of results) {
      if (r.status === "rejected") errors.push(r.reason)
      else if (r.value) saved++
    }
  }
  if (errors.length) console.error(`[study] ${errors.length} suggested topics not saved, the first because:`, errors[0])
  return { saved, failed: errors.length }
}

/** Adds a typed topic as kept. A removed topic of that title comes back; one that is already there is left alone. */
export async function addStudyTopic(
  businessId: string,
  input: StudyTopicCreateInput,
  createdBy: string,
): Promise<{ topic: StudyTopic; result: "added" | "restored" | "exists" }> {
  const db = getClient()
  const added = await db
    .from("study_topics")
    .insert({ ...input, business_id: businessId, status: "kept", created_by: createdBy })
    .select()
    .single()
  if (!added.error) return { topic: added.data as StudyTopic, result: "added" }
  if (added.error.code !== TITLE_TAKEN) fail("addStudyTopic", added.error)

  const there = (await listStudyTopics(businessId)).find((t) => titleKey(t.title) === titleKey(input.title))
  if (!there) fail("addStudyTopic", added.error)
  if (there.status !== "dismissed") return { topic: there, result: "exists" }
  const { data, error } = await db
    .from("study_topics")
    .update({ status: "kept", ...(input.body_area && { body_area: input.body_area }) })
    .eq("business_id", businessId)
    .eq("id", there.id)
    .select()
    .single()
  if (error) fail("addStudyTopic", error)
  return { topic: data as StudyTopic, result: "restored" }
}

/**
 * Only a suggestion is moved, so one that was removed a moment ago stays removed. Answers the topic when it is kept now,
 * also when it was before; null when it was removed or is not in this business.
 */
export async function keepStudyTopic(businessId: string, id: string): Promise<StudyTopic | null> {
  const { data, error } = await getClient()
    .from("study_topics")
    .update({ status: "kept" })
    .eq("business_id", businessId)
    .eq("id", id)
    .eq("status", "suggested")
    .select()
    .maybeSingle()
  if (error) fail("keepStudyTopic", error)
  const topic = (data as StudyTopic | null) ?? (await getStudyTopic(businessId, id))
  return topic?.status === "kept" ? topic : null
}

/**
 * Deletes a typed topic, and marks a suggestion dismissed. The gap its page left (00315) goes too, as it leads to that
 * page: with a typed one the database does that. Null when the topic is not in this business.
 */
export async function removeStudyTopic(businessId: string, id: string): Promise<StudyTopic | null> {
  const db = getClient()
  const topic = await getStudyTopic(businessId, id)
  if (!topic) return null
  const typed = topic.course_ids.length === 0
  const { error } = typed
    ? await db.from("study_topics").delete().eq("business_id", businessId).eq("id", id)
    : await db.from("study_topics").update({ status: "dismissed" }).eq("business_id", businessId).eq("id", id)
  if (error) fail("removeStudyTopic", error)
  if (!typed) {
    const gap = await db.from("study_questions").delete().eq("business_id", businessId).eq("topic_id", id)
    if (gap.error) fail("removeStudyTopic", gap.error)
  }
  return topic
}
