// lib/study/topic-view.ts — the topics as the Topics page shows them.
import type { StudyTopic } from "@/lib/db/study-topics"
import { STUDY_BODY_AREA_CODES, bodyAreaLabel, type StudyBodyArea } from "@/lib/study/body-areas"

export interface TopicView {
  id: string
  title: string
  area: StudyBodyArea | null
  kept: boolean
  /** Typed by the coach, not found in a course. */
  typed: boolean
  /** The courses it was found in that are still here. */
  courses: string[]
}

/** The order on the page: the body areas, then no one area. */
export const TOPIC_AREAS: readonly (StudyBodyArea | null)[] = [...STUDY_BODY_AREA_CODES, null]
export const topicAreaLabel = (area: StudyBodyArea | null) => (area ? bodyAreaLabel(area) : "General")

/** By body area, kept ones first, then by name. A removed topic is left out, and so is a course deleted since. */
export function toTopicViews(topics: StudyTopic[], courses: { id: string; title: string }[]): TopicView[] {
  return topics
    .filter((t) => t.status !== "dismissed")
    .map((t) => ({
      id: t.id,
      title: t.title,
      area: t.body_area,
      kept: t.status === "kept",
      typed: t.course_ids.length === 0,
      courses: courses.filter((c) => t.course_ids.includes(c.id)).map((c) => c.title),
    }))
    .sort(
      (a, b) =>
        TOPIC_AREAS.indexOf(a.area) - TOPIC_AREAS.indexOf(b.area) ||
        Number(b.kept) - Number(a.kept) ||
        a.title.localeCompare(b.title),
    )
}

export function coursesLine({ courses, typed }: Pick<TopicView, "courses" | "typed">): string {
  if (typed) return "You added this"
  if (!courses.length) return "Its course was deleted"
  const more = courses.length - 2
  return courses.slice(0, 2).join(", ") + (more > 0 ? ` and ${more} more` : "")
}
