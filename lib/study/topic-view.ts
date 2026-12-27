// lib/study/topic-view.ts — the topics as the Topics page shows them.
import type { StudyTopicPage } from "@/lib/db/study-outputs"
import type { StudyTopic } from "@/lib/db/study-topics"
import { bodyAreaLabel, type BodyArea, type StudyBodyArea } from "@/lib/study/body-areas"
import { isTopicOutOfDate, type TopicLibrary } from "@/lib/study/topic-page"

/**
 * How a kept topic's page stands. One that can be read is "ready", also when making it again did not work; one
 * that was made and found nothing in the courses is "uncovered".
 */
export type TopicPageState = "ready" | "uncovered" | "writing" | "failed" | "none"

export interface TopicView {
  id: string
  title: string
  area: StudyBodyArea | null
  kept: boolean
  /** Typed by the coach, not found in a course. */
  typed: boolean
  /** The courses that cover it and are still here: those it was found in, and those its page draws on. */
  courses: string[]
  page: TopicPageState
  /** The files have changed since its page was made. */
  outOfDate: boolean
}

/** What stands for no one area where there can only be a word: in a page's address, and in a select. */
export const GENERAL = "general"
const GENERAL_LABEL = "General"
export const topicAreaLabel = (area: StudyBodyArea | null, areas: readonly BodyArea[]) =>
  area ? bodyAreaLabel(area, areas) : GENERAL_LABEL
/** The order on the page: the body areas, then no one area. */
export const topicAreas = (areas: readonly BodyArea[]): { area: StudyBodyArea | null; label: string }[] => [
  ...areas.map(({ code, label }) => ({ area: code, label })),
  { area: null, label: GENERAL_LABEL },
]

const isWriting = (page: StudyTopicPage) => page.status === "queued" || page.status === "generating"

function pageState(page: StudyTopicPage | undefined): TopicPageState {
  if (!page) return "none"
  if (isWriting(page)) return "writing"
  if (page.content?.covered === false) return "uncovered"
  return page.content ? "ready" : "failed"
}

/**
 * By body area, kept ones first, then by name. A removed topic is left out, and so is a course deleted since. Without
 * `library` nothing is compared, so none is out of date.
 */
export function toTopicViews(
  topics: StudyTopic[],
  courses: { id: string; title: string }[],
  pages: StudyTopicPage[],
  library: TopicLibrary | null,
  areas: readonly BodyArea[],
): TopicView[] {
  const pageOf = new Map(pages.map((p) => [p.topic_id, p]))
  const order = topicAreas(areas).map((a) => a.area)
  return topics
    .filter((t) => t.status !== "dismissed")
    .map((t) => ({ t, page: pageOf.get(t.id) }))
    .map(({ t, page }) => ({
      id: t.id,
      title: t.title,
      // An area deleted while the topics were being read is no area any more.
      area: order.includes(t.body_area) ? t.body_area : null,
      kept: t.status === "kept",
      typed: t.course_ids.length === 0,
      courses: courses
        .filter(({ id }) => t.course_ids.includes(id) || page?.content?.courses.some((c) => c.course_id === id))
        .map((c) => c.title),
      page: pageState(page),
      outOfDate:
        !!library && !!page?.content && !isWriting(page) && isTopicOutOfDate(t.body_area, page.content, library),
    }))
    .sort(
      (a, b) =>
        order.indexOf(a.area) - order.indexOf(b.area) ||
        Number(b.kept) - Number(a.kept) ||
        a.title.localeCompare(b.title),
    )
}

export function coursesLine({ courses, typed, page }: Pick<TopicView, "courses" | "typed" | "page">): string {
  if (!courses.length) {
    // One he added himself is looked for in the courses only when its page is written.
    if (typed && page === "uncovered") return "No course covers it yet"
    return typed && page !== "ready" ? "Shown when its page is written" : "Its course was deleted"
  }
  const more = courses.length - 2
  return courses.slice(0, 2).join(", ") + (more > 0 ? ` and ${more} more` : "")
}

/** The kept topics found in a course, or whose page draws on it (`drawnOn`, topic ids), by name. */
export const topicsOfCourse = (courseId: string, topics: StudyTopic[], drawnOn: string[]) =>
  topics
    .filter((t) => t.status === "kept" && (t.course_ids.includes(courseId) || drawnOn.includes(t.id)))
    .map(({ id, title }) => ({ id, title }))
    .sort((a, b) => a.title.localeCompare(b.title))
