// lib/study/question-view.ts — a question and its answer as they are shown, and a gap. What was left out, the passages
// and the cost never leave the server: only how many points were left out does.
import type { GapStatus, StoredQuestion, StudyGap } from "@/lib/db/study-questions"
import type { StudySource } from "@/lib/db/study-outputs"
import { bodyAreaLabel, type BodyArea, type StudyBodyArea } from "@/lib/study/body-areas"
import { toLineViews } from "@/lib/study/overview-view"
import { COURSE_REMOVED, type TopicPoint } from "@/lib/study/topic-page"

/** The most the database takes (migration 00311). */
export const QUESTION_MAX = 500

/** For an answer with `notChecked` points: the route says it with a new one, the page with one opened later. */
export const PART_NOT_CHECKED = "Part of this answer could not be checked, so it was left out."

export interface QuestionView {
  question: string
  /** e.g. 18 Dec 2026. Written here, on the server, so the browser shows the same day. */
  askedOn: string
  /** False when the courses do not cover it; then there are no points. */
  covered: boolean
  /** True when only some courses or body areas were asked. */
  filtered: boolean
  /** The names of the body areas and courses it was asked of. None: all of them. */
  askedOf: string[]
  points: TopicPoint[]
  /** Points that were written and are not shown, because the courses do not clearly say them. */
  leftOut: number
  /** Points that were written and are not shown, because the check of them went wrong. */
  notChecked: number
  /** How many of the files it was asked of had not been read then. */
  unreadFiles: number
  /** True while it is a gap that has not been dismissed. */
  onGapList: boolean
}

/** One asked before. */
export interface RecentQuestion extends QuestionView {
  id: string
  /** More than once only for a gap: nearly the same question counts as the same one. */
  timesAsked: number
  /** The same as the page's two choices, to ask it again. Null for all, and for one that has been removed. */
  area: StudyBodyArea | null
  courseId: string | null
}

/** A question that no course covers, on the list of gaps. */
export interface GapView {
  id: string
  question: string
  timesAsked: number
  /** Both e.g. 18 Dec 2026. */
  firstAsked: string
  lastAsked: string
  status: GapStatus
  /** The topic whose page left it. Nobody asked that one: it was added on the day of `firstAsked`. */
  topicId: string | null
}

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" })

/** `courses` and `areas` are all of the business's, with their names now. */
export function toQuestionView(
  asked: Omit<StoredQuestion, "id" | "times_asked">,
  courses: { id: string; title: string }[],
  sources: ReadonlyMap<string, StudySource>,
  areas: readonly BodyArea[],
): QuestionView {
  const { body_areas, course_ids } = asked
  const { lines, left_out, unread_files } = asked.answer
  const titles = new Map(courses.map((c) => [c.id, c.title]))
  // A line that lost only one of its courses is still there.
  const kept = new Set(lines.map((l) => l.text))
  return {
    question: asked.question,
    askedOn: day.format(new Date(asked.last_asked_at)),
    covered: lines.length > 0,
    filtered: body_areas.length + course_ids.length > 0,
    askedOf: [
      ...body_areas.map((a) => bodyAreaLabel(a, areas)),
      ...course_ids.map((id) => titles.get(id) ?? COURSE_REMOVED),
    ],
    points: toLineViews(lines, sources).map((l, i) => ({
      ...l,
      courses: lines[i].course_ids.map((id) => titles.get(id) ?? COURSE_REMOVED),
    })),
    leftOut: left_out.filter((l) => l.reason !== "not_checked" && !kept.has(l.text)).length,
    notChecked: left_out.filter((l) => l.reason === "not_checked").length,
    unreadFiles: unread_files,
    onGapList: asked.gap_status === "open" || asked.gap_status === "drafted",
  }
}

export function toRecentQuestion(
  asked: StoredQuestion,
  courses: { id: string; title: string }[],
  sources: ReadonlyMap<string, StudySource>,
  areas: readonly BodyArea[],
): RecentQuestion {
  return {
    ...toQuestionView(asked, courses, sources, areas),
    id: asked.id,
    timesAsked: asked.times_asked,
    // The page asks of one of each at most.
    area: asked.body_areas.find((code) => areas.some((a) => a.code === code)) ?? null,
    courseId: asked.course_ids.find((id) => courses.some((c) => c.id === id)) ?? null,
  }
}

export const toGapView = (gap: StudyGap): GapView => ({
  id: gap.id,
  question: gap.question,
  timesAsked: gap.times_asked,
  firstAsked: day.format(new Date(gap.created_at)),
  lastAsked: day.format(new Date(gap.last_asked_at)),
  status: gap.gap_status,
  topicId: gap.topic_id,
})
