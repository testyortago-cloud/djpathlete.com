// lib/study/topic-page.ts — a topic's page as it is shown: each section with its courses by name, who checked it, and
// whether the files have changed since it was made.
import type { TopicPassage } from "@/lib/db/study-chunks"
import type { StudyFileSummary } from "@/lib/db/study-files"
import type { StudySource, StudyTopicOutput } from "@/lib/db/study-outputs"
import type { StudyBodyArea } from "@/lib/study/body-areas"
import {
  citedIds,
  toLineViews,
  toWriteUpView,
  type Made,
  type OverviewSectionView,
  type WriteUpView,
} from "@/lib/study/overview-view"
import type { TopicContent, TopicLine } from "@/lib/study/topic-plan"

export const COURSE_REMOVED = "A course you removed"

type LineView = OverviewSectionView["lines"][number]
export interface TopicCourse {
  id: string
  title: string
  /** False when it has been deleted: its points stay, under COURSE_REMOVED. */
  here: boolean
}
/** A point that names the courses it is from. */
export type TopicPoint = LineView & { courses: string[] }
export interface CoursePoints {
  course: TopicCourse
  lines: LineView[]
}
export interface TopicBody {
  /** False when no course says anything about the topic. */
  covered: boolean
  /** The courses with a line on the page. */
  courses: TopicCourse[]
  says: CoursePoints[]
  agree: TopicPoint[]
  differ: { about: string; sides: (LineView & { course: TopicCourse })[] }[]
  handsOn: CoursePoints[]
  refer: TopicPoint[]
  /** Which text this is: what a check is sent with. */
  generatedAt: string
  /** Null when nobody has checked this text. `by` is null for somebody whose account is gone. */
  checked: { on: string; by: string | null } | null
}
export type TopicPageView = WriteUpView<Made & TopicBody>

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" })

/** `courses` are all of the business's, with their names now. `checkedBy` is the name of the one who checked it, or "you". */
export function toTopicPageView(
  output: StudyTopicOutput,
  courses: { id: string; title: string }[],
  sources: ReadonlyMap<string, StudySource>,
  checkedBy: string | null,
): TopicPageView {
  const titles = new Map(courses.map((c) => [c.id, c.title]))
  // More than one is numbered, so that two sides of a difference never have the same name.
  const removed = (output.content?.courses ?? []).map((c) => c.course_id).filter((id) => !titles.has(id))
  const courseOf = (id: string): TopicCourse => {
    const gone = removed.length > 1 ? `${COURSE_REMOVED} (${removed.indexOf(id) + 1})` : COURSE_REMOVED
    return { id, title: titles.get(id) ?? gone, here: titles.has(id) }
  }
  const points = (lines: TopicLine[]): TopicPoint[] =>
    toLineViews(lines, sources).map((l, i) => ({ ...l, courses: lines[i].course_ids.map((id) => courseOf(id).title) }))

  return toWriteUpView(output, ({ covered, courses: own, sections: { summary, agree, differ, hands_on, refer } }) => {
    const drawsOn = own.map((c) => courseOf(c.course_id))
    const byCourse = (lines: TopicLine[]): CoursePoints[] =>
      drawsOn
        .map((course) => ({
          course,
          lines: toLineViews(
            lines.filter((l) => l.course_ids.includes(course.id)),
            sources,
          ),
        }))
        .filter((c) => c.lines.length > 0)
    return {
      covered,
      courses: drawsOn,
      says: byCourse(summary),
      agree: points(agree),
      differ: differ.map(({ about, sides }) => ({
        about,
        sides: toLineViews(sides, sources).map((l, i) => ({ ...l, course: courseOf(sides[i].course_id) })),
      })),
      handsOn: byCourse(hands_on),
      refer: points(refer),
      generatedAt: output.generated_at!, // set in the same write as the content
      checked: output.checked_at ? { on: day.format(new Date(output.checked_at)), by: checkedBy } : null,
    }
  })
}

/** The whole library, without its words: every passage, and every file. */
export interface TopicLibrary {
  passages: Pick<TopicPassage, "id" | "file_id" | "body_areas">[]
  files: Pick<StudyFileSummary, "id" | "status" | "processed_at">[]
}

/**
 * A passage the page cites is gone, or a file that was not ready when its courses were read is ready now and has
 * something about the topic's body area (anything at all, for a general topic). Any other change does not touch it.
 * Compared when a page loads, never stored, like overviewChanges.
 */
export function isTopicOutOfDate(
  area: StudyBodyArea | null,
  content: TopicContent,
  { passages, files }: TopicLibrary,
): boolean {
  const here = new Set(passages.map((p) => p.id))
  if (citedIds(content).some((id) => !here.has(id))) return true
  const readAt = Date.parse(content.read_at)
  const since = new Set(
    files.filter((f) => f.status === "ready" && f.processed_at && Date.parse(f.processed_at) > readAt).map((f) => f.id),
  )
  return passages.some((p) => since.has(p.file_id) && (!area || p.body_areas.includes(area)))
}
