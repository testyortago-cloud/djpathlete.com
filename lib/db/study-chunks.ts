// lib/db/study-chunks.ts — Study passages (migration 00306). Written only by functions/src/study/index-file.ts;
// read here, and cleared here when a file could not be sent to be read. Every call carries the business: the RPC filters on it first, and the count filters on it too.
import type { SupabaseClient } from "@supabase/supabase-js"
import type { StudyBodyArea } from "@/lib/study/body-areas"

export interface StudyChunkMatch {
  id: string
  business_id: string
  course_id: string
  file_id: string
  position: number
  text: string
  page_number: number | null
  start_seconds: number | null
  end_seconds: number | null
  snapshot_path: string | null
  body_areas: StudyBodyArea[]
  created_at: string
  /** Reciprocal-rank-fusion score of the vector and full-text ranks. Higher is better; only the order means much. */
  score: number
  /** How close its meaning is to the question's: 1 minus the cosine distance, whichever way it was found (migration 00311). */
  similarity: number
}

export interface StudyChunkSearch {
  /** The question's 384-dim embedding (openai/text-embedding-3-small via OpenRouter, lib/ai/embeddings.ts). */
  embedding: number[]
  /** The question's words, for the full-text arm. Blank skips that arm. */
  query: string
  areas?: StudyBodyArea[]
  courseIds?: string[]
  limit?: number
}

export async function matchStudyChunks(
  supabase: SupabaseClient,
  businessId: string,
  { embedding, query, areas, courseIds, limit = 20 }: StudyChunkSearch,
): Promise<StudyChunkMatch[]> {
  const { data, error } = await supabase.rpc("match_study_chunks", {
    p_business_id: businessId,
    p_embedding: JSON.stringify(embedding),
    p_query: query,
    p_areas: areas?.length ? areas : null,
    p_course_ids: courseIds?.length ? courseIds : null,
    p_limit: limit,
  })
  if (error) throw new Error(`[study] passage search failed: ${error.message}`)
  return (data ?? []) as StudyChunkMatch[]
}

/**
 * TWIN of clearStudyChunks in functions/src/study/index-file.ts, without its run token: this runs when a claimed
 * file never reached the queue, so no run exists. Removes one file's passages.
 */
export async function clearStudyChunksForFile(
  supabase: SupabaseClient,
  businessId: string,
  fileId: string,
): Promise<void> {
  const { error } = await supabase.from("study_chunks").delete().eq("business_id", businessId).eq("file_id", fileId)
  if (error) throw new Error(`[study] could not clear passages of file ${fileId}: ${error.message}`)
}

/** Passages per file in one course: { fileId: count }. A file with none is absent. */
export async function countStudyChunksByFile(
  supabase: SupabaseClient,
  businessId: string,
  courseId: string,
): Promise<Record<string, number>> {
  // ponytail: counts in JS over one column, a page of PAGE rows at a time (PostgREST caps a response at its max-rows,
  // so one request would undercount a big course). A course is a few thousand passages; add a grouped RPC if not.
  const PAGE = 1000
  const counts: Record<string, number> = {}
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("study_chunks")
      .select("file_id")
      .eq("business_id", businessId)
      .eq("course_id", courseId)
      .order("id")
      .range(from, from + PAGE - 1)
    if (error) throw new Error(`[study] could not count passages: ${error.message}`)
    const rows = (data ?? []) as { file_id: string }[]
    for (const r of rows) counts[r.file_id] = (counts[r.file_id] ?? 0) + 1
    if (rows.length < PAGE) return counts
  }
}

type PassagePlace = { id: string; file_id: string; position: number }

/** Every row of a query. PostgREST answers 1000 at most: one request would silently cut a big course short. */
async function allPassages<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const PAGE = 1000
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1)
    if (error) throw new Error(`[study] could not read passages: ${error.message}`)
    const rows = (data ?? []) as T[]
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
}

/** Every passage of a course with its words, to work out what a write-up would cost. Ordered by id, not for reading. */
export async function listStudyPassageTexts(
  supabase: SupabaseClient,
  businessId: string,
  courseId: string,
): Promise<(PassagePlace & { text: string })[]> {
  return allPassages((from, to) =>
    supabase
      .from("study_chunks")
      .select("id, file_id, position, text")
      .eq("business_id", businessId)
      .eq("course_id", courseId)
      .order("id")
      .range(from, to),
  )
}

/** The first passage of each file that has been read: what a file is about, when its name does not say it. */
export async function listStudyFirstPassages(
  supabase: SupabaseClient,
  businessId: string,
  courseId: string,
): Promise<{ id: string; file_id: string; text: string }[]> {
  return allPassages((from, to) =>
    supabase
      .from("study_chunks")
      .select("id, file_id, text")
      .eq("business_id", businessId)
      .eq("course_id", courseId)
      .eq("position", 0)
      .order("id")
      .range(from, to),
  )
}

/** Like listStudyPassageTexts, without the words, for the course page, which only asks whether the files have changed. */
export async function listStudyPassageIds(
  supabase: SupabaseClient,
  businessId: string,
  courseId: string,
): Promise<PassagePlace[]> {
  return allPassages((from, to) =>
    supabase
      .from("study_chunks")
      .select("id, file_id, position")
      .eq("business_id", businessId)
      .eq("course_id", courseId)
      .order("id")
      .range(from, to),
  )
}

export interface TopicPassage {
  id: string
  course_id: string
  file_id: string
  position: number
  text: string
  body_areas: StudyBodyArea[]
}

/** Every passage of a business, to suggest topics from. Ordered by id, not for reading. */
// ponytail: reads every word of every course to send the first 80 of each passage. Fine for a few thousand passages;
// past that, cut the words in SQL.
export async function listStudyTopicPassages(supabase: SupabaseClient, businessId: string): Promise<TopicPassage[]> {
  return allPassages((from, to) =>
    supabase
      .from("study_chunks")
      .select("id, course_id, file_id, position, text, body_areas")
      .eq("business_id", businessId)
      .order("id")
      .range(from, to),
  )
}

/**
 * The same without the words, or only those of one course: for the body areas, and to tell whether a topic's page is out
 * of date.
 */
export async function listStudyPassageAreas(
  supabase: SupabaseClient,
  businessId: string,
  courseId?: string,
): Promise<Pick<TopicPassage, "id" | "file_id" | "body_areas">[]> {
  return allPassages((from, to) =>
    supabase
      .from("study_chunks")
      .select("id, file_id, body_areas")
      .eq("business_id", businessId)
      .match(courseId ? { course_id: courseId } : {})
      .order("id")
      .range(from, to),
  )
}

/** Where one passage's picture is in the bucket. Null when it has none, or is not in this business. */
export async function getStudyPicturePath(
  supabase: SupabaseClient,
  businessId: string,
  id: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from("study_chunks")
    .select("snapshot_path")
    .eq("business_id", businessId)
    .eq("id", id)
    .maybeSingle()
  if (error) throw new Error(`[study] could not find the picture of passage ${id}: ${error.message}`)
  return (data as { snapshot_path: string | null } | null)?.snapshot_path ?? null
}
