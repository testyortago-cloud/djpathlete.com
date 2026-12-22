// lib/study/topic-plan.ts — what a topic's page costs, worked out without a search or a model: spends nothing. Server only.
import { listStudyTopicPassages } from "@/lib/db/study-chunks"
import { listStudyFileSummaries } from "@/lib/db/study-files"
import { isWaitingToBeRead } from "@/lib/study/course-status"
import { checkCost, costLabel, PRICES_PER_MILLION } from "@/lib/study/estimate"
import { sourceHash, type WrittenSection } from "@/lib/study/overview-plan"
import { createServiceRoleClient } from "@/lib/supabase"

/** TWIN of the same types in functions/src/study/generate-topic.ts (functions/ cannot import lib/). */
export interface TopicLine {
  text: string
  cites: string[]
  /** The courses its passages are from: one, except where courses agree, and in `refer`. */
  course_ids: string[]
}
export interface TopicDifference {
  about: string
  sides: { course_id: string; text: string; cites: string[] }[]
}
export interface TopicContent {
  title: string
  /** False when no course says anything about the topic: a normal answer, with every section empty. */
  covered: boolean
  /** When the courses were read for it: a file that was ready only after this is not in it. */
  read_at: string
  /** Lines left out of it. The row's own dropped_lines belongs to the latest run. */
  dropped: number
  /** The courses with at least one line here. */
  courses: { course_id: string; title: string }[]
  sections: {
    summary: TopicLine[]
    agree: TopicLine[]
    differ: TopicDifference[]
    hands_on: TopicLine[]
    refer: TopicLine[]
  }
}
export interface TopicDraft {
  /** topicSourceHash of all the courses: when one has changed, the draft is not used. */
  source_hash: string
  passage_ids: string[]
  sections: WrittenSection[]
  dropped: number
}

/** Over the ids of ALL the passages of a course's ready files, in any order. TWIN of source_hash in loadTopicCourses. */
export const topicCourseHash = (passageIds: string[]) => sourceHash([...passageIds].sort())

/** TWINS of the same names in functions/src/study/find-topic-passages.ts. */
export const topicSourceHash = (courses: { id: string; source_hash: string }[]) =>
  sourceHash(courses.map((c) => `${c.id} ${c.source_hash}`).sort())
export const titleShare = (courses: number) => Math.min(20, Math.max(6, Math.floor(60 / courses)))
export const EXTRA_SHARE = 5
export const MAX_TOPIC_PASSAGES = 80
export const ALWAYS_KEPT = 3

/** The most lines each call is asked for: the sums of LINE_LIMITS in functions/src/study/generate-topic.ts (tested). */
export const FIRST_LINES = 54
export const SECOND_LINES = 28

/**
 * All set high, so that the cost shown is not under the real one. Going by what the model counted (18 December 2026), a
 * token was 2.3 to 2.5 characters of slides, the instructions 1,500 tokens, and a line about 50.
 * In characters, not words: slides are full of short lines, numbers and bullets, and took 2.7 tokens a word.
 */
const CHARS_PER_TOKEN = 2.1
const TOKENS_PER_PASSAGE_TAG = 25
const PROMPT_TOKENS = 2_000
const THINKING_TOKENS = 3_000
const TOKENS_PER_LINE = 75
/** The passages a line names, at their average length. The real pages had 1.0 to 1.2. */
const PASSAGES_PER_LINE = 2

export interface TopicPlan {
  /** The courses with something read. None: there is nothing to write from. */
  courses: { id: string; source_hash: string }[]
  /** The most passages the writer can be given, and the most characters those can have. */
  passages: number
  chars: number
  unreadFiles: number
}

export async function loadTopicPlan(businessId: string): Promise<TopicPlan> {
  const [files, all] = await Promise.all([
    listStudyFileSummaries(businessId),
    listStudyTopicPassages(createServiceRoleClient(), businessId),
  ])
  const ready = new Set(files.filter((f) => f.status === "ready").map((f) => f.id))
  const byCourse = new Map<string, { id: string; chars: number }[]>()
  for (const p of all) {
    if (!ready.has(p.file_id)) continue
    byCourse.set(p.course_id, [...(byCourse.get(p.course_id) ?? []), { id: p.id, chars: p.text.length }])
  }

  // Which passages the search will find is not known, so the longest it could find are counted.
  const longest = (lengths: number[], n: number) => [...lengths].sort((a, b) => b - a).slice(0, n)
  const share = titleShare(byCourse.size) + 2 * EXTRA_SHARE
  const limit = Math.max(MAX_TOPIC_PASSAGES, ALWAYS_KEPT * byCourse.size)
  const found = [...byCourse.values()].flatMap((own) =>
    longest(
      own.map((p) => p.chars),
      share,
    ),
  )
  const counted = longest(found, limit)
  return {
    courses: [...byCourse].map(([id, own]) => ({ id, source_hash: topicCourseHash(own.map((p) => p.id)) })),
    passages: counted.length,
    chars: counted.reduce((a, b) => a + b, 0),
    unreadFiles: files.filter((f) => isWaitingToBeRead(f)).length,
  }
}

/**
 * What a run should cost at most: set high, but not a ceiling. Only the passages are sure. The model is asked to keep to
 * the line limits and may think for longer than is counted here, and a second try is not counted (see checkCost).
 * `draft` is what Try again carries on from; it holds the first call's lines, so only the second call
 * is left.
 */
export function estimateTopic(plan: TopicPlan, draft: TopicDraft | null): { usd: number; label: string } {
  const carriesOn = draft?.source_hash === topicSourceHash(plan.courses)
  const calls = [...(carriesOn ? [] : [FIRST_LINES]), ...(plan.courses.length > 1 ? [SECOND_LINES] : [])]
  const { sonnet } = PRICES_PER_MILLION
  const read = PROMPT_TOKENS + plan.chars / CHARS_PER_TOKEN + plan.passages * TOKENS_PER_PASSAGE_TAG
  // The check of the draft's lines that name two courses is not saved, so every line is counted; and a line that names
  // two courses, as all of the second call's do, is checked again for each course.
  // What checking a difference costs (Haiku, far under a cent) is well inside this.
  const checked = FIRST_LINES + 2 * SECOND_LINES
  const passageTokens = plan.passages ? plan.chars / CHARS_PER_TOKEN / plan.passages : 0
  const usd =
    calls.reduce(
      (n, lines) => n + read * sonnet.input + (THINKING_TOKENS + lines * TOKENS_PER_LINE) * sonnet.output,
      0,
    ) /
      1_000_000 +
    checkCost(checked, checked * PASSAGES_PER_LINE * passageTokens)
  return { usd, label: costLabel(usd) }
}
