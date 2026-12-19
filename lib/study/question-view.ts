// lib/study/question-view.ts — a question and its answer as they are shown. What was left out, the passages and the
// cost never leave the server: only how many points were left out does.
import type { AskedQuestion, StoredQuestion } from "@/lib/db/study-questions"
import type { StudySource } from "@/lib/db/study-outputs"
import { bodyAreaLabel, type StudyBodyArea } from "@/lib/study/body-areas"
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
  points: TopicPoint[]
  /** Points that were written and are not shown, because the courses do not clearly say them. */
  leftOut: number
  /** Points that were written and are not shown, because the check of them went wrong. */
  notChecked: number
  /** How many of the files it was asked of had not been read then. */
  unreadFiles: number
}

/** One asked before. */
export interface RecentQuestion extends QuestionView {
  id: string
  /** More than once only for a gap: nearly the same question counts as the same one. */
  timesAsked: number
  /** The names of the body areas and courses it was asked of. None: all of them. */
  askedOf: string[]
  /** The same as the page's two choices, to ask it again. Null for all, and for a course that has been removed. */
  area: StudyBodyArea | null
  courseId: string | null
}

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" })

/** `courses` are all of the business's, with their names now. */
export function toQuestionView(
  asked: Pick<AskedQuestion, "question" | "body_areas" | "course_ids" | "answer"> & { last_asked_at: string },
  courses: { id: string; title: string }[],
  sources: ReadonlyMap<string, StudySource>,
): QuestionView {
  const { lines, left_out, unread_files } = asked.answer
  const titles = new Map(courses.map((c) => [c.id, c.title]))
  // A line that lost only one of its courses is still there.
  const kept = new Set(lines.map((l) => l.text))
  return {
    question: asked.question,
    askedOn: day.format(new Date(asked.last_asked_at)),
    covered: lines.length > 0,
    filtered: asked.body_areas.length + asked.course_ids.length > 0,
    points: toLineViews(lines, sources).map((l, i) => ({
      ...l,
      courses: lines[i].course_ids.map((id) => titles.get(id) ?? COURSE_REMOVED),
    })),
    leftOut: left_out.filter((l) => l.reason !== "not_checked" && !kept.has(l.text)).length,
    notChecked: left_out.filter((l) => l.reason === "not_checked").length,
    unreadFiles: unread_files,
  }
}

export function toRecentQuestion(
  asked: StoredQuestion,
  courses: { id: string; title: string }[],
  sources: ReadonlyMap<string, StudySource>,
): RecentQuestion {
  const titles = new Map(courses.map((c) => [c.id, c.title]))
  const { body_areas, course_ids } = asked
  return {
    ...toQuestionView(asked, courses, sources),
    id: asked.id,
    timesAsked: asked.times_asked,
    askedOf: [...body_areas.map(bodyAreaLabel), ...course_ids.map((id) => titles.get(id) ?? COURSE_REMOVED)],
    // The page asks of one of each at most.
    area: body_areas[0] ?? null,
    courseId: course_ids.find((id) => titles.has(id)) ?? null,
  }
}
