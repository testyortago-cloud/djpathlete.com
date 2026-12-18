// functions/src/study/find-topic-passages.ts — which passages of a business's courses a topic's page is written from.
// Every course is searched by itself, so a big one cannot crowd out a small one.
import type { SupabaseClient } from "@supabase/supabase-js"
import { embedTexts } from "../ai/embeddings.js"
import { loadPassages, readAll, type LoadedPassage } from "./load-passages.js"
import { sourceHash } from "./run-write-up.js"

export interface TopicCourse {
  id: string
  title: string
  /** Over the ids of every passage of the course's ready files, sorted: it changes when any of them is read again. */
  source_hash: string
  /** All of them, in reading order. */
  passages: LoadedPassage[]
}

/**
 * The business's courses that have something read, oldest first.
 * ponytail: loads every word of every course to use 80 passages of them. Fine for a few thousand passages; past that,
 * load the ids first and the words of the found ones only.
 */
export async function loadTopicCourses(supabase: SupabaseClient, businessId: string): Promise<TopicCourse[]> {
  const rows = await readAll<{ id: string; title: string }>("courses", (from, to) =>
    supabase
      .from("study_courses")
      .select("id, title")
      .eq("business_id", businessId)
      .order("created_at")
      .order("id")
      .range(from, to),
  )
  const courses: TopicCourse[] = []
  for (const { id, title } of rows) {
    const passages = await loadPassages(supabase, { businessId, courseId: id })
    if (passages.length)
      courses.push({ id, title, source_hash: sourceHash(passages.map((p) => p.id).sort()), passages })
  }
  return courses
}

/** TWIN of the same name in lib/study/topic-plan.ts. Over all the courses, whatever their order: what a draft was written from. */
export const topicSourceHash = (courses: { id: string; source_hash: string }[]) =>
  sourceHash(courses.map((c) => `${c.id} ${c.source_hash}`).sort())

/** TWINS of the same names in lib/study/topic-plan.ts: the cost shown counts on these limits. */
export const titleShare = (courses: number) => Math.min(20, Math.max(6, Math.floor(60 / courses)))
export const EXTRA_SHARE = 5
export const MAX_TOPIC_PASSAGES = 80
export const ALWAYS_KEPT = 3

/** A passage found, with the search's own score. Scores are by rank within one course, so they compare across courses. */
export type Hit = { id: string; score: number }

/**
 * `found` is, for each course, its hits in the title search, then in each of the other two, the best first. Answers the
 * ids to use: each course's share, and when that is too many in all, the best scored, but always a course's best 3. So
 * only past 26 courses can there be more than MAX_TOPIC_PASSAGES.
 * `small` has, at the same place as in `found`, all the ids of a course with no more than its share. Those are used
 * whatever the search found, because its index can miss a small course. Only when they do not all fit (past 13
 * courses) are they chosen like the rest, what was not found coming last.
 */
export function choosePassages(found: Hit[][][], small: (string[] | undefined)[] = []): Set<string> {
  const byCourse = found.map(([byTitle, ...others], i) => {
    const best = new Map<string, number>(small[i]?.map((id) => [id, 0]))
    const taken = [byTitle.slice(0, titleShare(found.length)), ...others.map((hits) => hits.slice(0, EXTRA_SHARE))]
    for (const { id, score } of taken.flat()) best.set(id, Math.max(score, best.get(id) ?? 0))
    return [...best].map(([id, score]) => ({ id, score })).sort((a, b) => b.score - a.score)
  })
  const best3 = byCourse.map((hits) => hits.slice(0, ALWAYS_KEPT))
  const whole = best3.map((hits, i) => (small[i] ? byCourse[i] : hits))
  const always = new Set((whole.flat().length <= MAX_TOPIC_PASSAGES ? whole : best3).flat())
  const rest = byCourse.flat().filter((h) => !always.has(h))
  const room = Math.max(0, MAX_TOPIC_PASSAGES - always.size)
  return new Set([...always, ...rest.sort((a, b) => b.score - a.score).slice(0, room)].map((h) => h.id))
}

const HANDS_ON = ["massage", "trigger point release", "stretch", "mobilisation", "exercise"]
const REFER_ON = ["red flags", "refer", "doctor", "scan", "emergency"]

/** match_study_chunks answers the best 40 by meaning and the best 40 by words, so never more than this. */
const ALL_IT_HAS = 80

/**
 * The three searches of each course. `query` is for the search by words, which wants all of them in one passage: the
 * title's words, and for the other two the title's with any one of the extra ones.
 * A hit of a file that is being read again is left out after the search, so all the hits are asked for.
 */
export async function findTopicPassages(
  supabase: SupabaseClient,
  businessId: string,
  title: string,
  courses: TopicCourse[],
): Promise<Set<string>> {
  // In the database's search language a dash, a quote and the word "or" mean something; in a title they do not.
  const words = title.replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\bor\b/gi, " ")
  const searches = [
    { text: title, query: words },
    ...[HANDS_ON, REFER_ON].map((extra) => ({
      text: `${title}: ${extra.join(", ")}`,
      query: extra.map((e) => `${words} "${e}"`).join(" or "),
    })),
  ]
  // Its cost, a hundred-thousandth of a cent, is not counted.
  const vectors = await embedTexts(searches.map((s) => s.text))
  const found: Hit[][][] = []
  for (const { id, passages } of courses) {
    const ready = new Set(passages.map((p) => p.id))
    found.push(
      await Promise.all(
        searches.map(async ({ query }, i) => {
          const { data, error } = await supabase.rpc("match_study_chunks", {
            p_business_id: businessId,
            p_embedding: JSON.stringify(vectors[i]),
            p_query: query,
            p_areas: null,
            p_course_ids: [id],
            p_limit: ALL_IT_HAS,
          })
          if (error) throw new Error(`[study] passage search failed: ${error.message}`)
          return ((data ?? []) as Hit[]).filter((h) => ready.has(h.id))
        }),
      ),
    )
  }
  const share = titleShare(courses.length)
  return choosePassages(
    found,
    courses.map(({ passages }) => (passages.length <= share ? passages.map((p) => p.id) : undefined)),
  )
}
