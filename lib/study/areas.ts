// lib/study/areas.ts — which body areas each course, module, topic and gap belongs to. The cards on the Study page, the
// courses table and an area's own page all read toAreas: a number is the length of the list behind it.
import type { TopicPassage } from "@/lib/db/study-chunks"
import type { StudyCourse } from "@/lib/db/study-courses"
import type { StudyFileSummary } from "@/lib/db/study-files"
import type { StudyModuleSummary } from "@/lib/db/study-modules"
import type { StudyGap } from "@/lib/db/study-questions"
import type { BodyArea, StudyBodyArea } from "@/lib/study/body-areas"
import { courseStatus, type CourseStatus } from "@/lib/study/course-status"
import { gapAreas } from "@/lib/study/gap-areas"
import { toGapView, type GapView } from "@/lib/study/question-view"
import { topicAreas, type TopicView } from "@/lib/study/topic-view"

/** This many passages about an area are never a stray one, however big the course is. */
const ENOUGH = 3

/** One area that a course or module is in. */
export interface Place {
  /** Null is General. */
  area: StudyBodyArea | null
  /** In words. */
  howMuch: string
  /** 0 to 1, to put the most about it first. 0 when only his own tag put it here. */
  share: number
}

const half = (some: number, all: number) => some * 2 >= all
const fifth = (some: number, all: number) => some * 5 >= all

/**
 * The areas that at least 3 passages, or a fifth of them, are about. `tags` are the areas of each passage, `areas` all
 * that the business has, in their order.
 */
export function foundAreas(tags: StudyBodyArea[][], areas: readonly BodyArea[]): StudyBodyArea[] {
  return areas
    .map((a) => a.code)
    .filter((area) => {
      const about = tags.filter((t) => t.includes(area)).length
      return about >= ENOUGH || (about > 0 && fifth(about, tags.length))
    })
}

/**
 * Where a course or module is: the areas its passages are about, the ones he tagged it with, and General when that is
 * none, or when half of it or more has no area. Never empty.
 */
export function placesOf(tags: StudyBodyArea[][], areas: readonly BodyArea[], byHand: StudyBodyArea[] = []): Place[] {
  const all = tags.length
  const place = (area: Place["area"], about: number): Place => ({
    area,
    howMuch: !all
      ? "Not read yet"
      : !about
        ? "Tagged by you"
        : half(about, all)
          ? "Most of it"
          : fifth(about, all)
            ? "Part of it"
            : "A little",
    share: all && about / all,
  })
  const found = foundAreas(tags, areas)
  const places = areas
    .map((a) => a.code)
    .filter((a) => found.includes(a) || byHand.includes(a))
    .map((a) => place(a, found.includes(a) ? tags.filter((t) => t.includes(a)).length : 0))
  if (!places.length) return [place(null, all)]
  const none = tags.filter((t) => !t.length).length
  return none && half(none, all) ? [...places, place(null, none)] : places
}

type Placed<T> = T & Omit<Place, "area">
export type AreaCourse = Placed<Pick<StudyCourse, "id" | "title" | "source"> & { status: CourseStatus }>
/** `course` is the name of its course. */
export type AreaModule = Placed<StudyModuleSummary & { course: string }>

export interface StudyArea {
  /** Null is General. */
  area: StudyBodyArea | null
  label: string
  /** The most about it first, like the modules. */
  courses: AreaCourse[]
  modules: AreaModule[]
  topics: TopicView[]
  /** Open, or with a post started. */
  gaps: GapView[]
  /** How many of them are open. */
  toStudy: number
}

/** Everything of one business. */
export interface StudyLibrary {
  areas: readonly BodyArea[]
  courses: Pick<StudyCourse, "id" | "title" | "source" | "body_areas">[]
  modules: StudyModuleSummary[]
  /** created_at tells an upload that stopped (course-status.ts). */
  files: (Pick<StudyFileSummary, "id" | "course_id" | "module_id" | "kind" | "status"> & { created_at?: string })[]
  passages: Pick<TopicPassage, "file_id" | "body_areas">[]
  /** As the Topics page lists them. */
  topics: TopicView[]
  /** The dismissed ones are left out here. */
  gaps: StudyGap[]
}

/** The body areas, then General, each with its lists. */
export function toAreas({ areas, courses, modules, files, passages, topics, gaps }: StudyLibrary): StudyArea[] {
  const tagsOf = new Map<string, StudyBodyArea[][]>(files.map((f) => [f.id, []]))
  for (const p of passages) tagsOf.get(p.file_id)?.push(p.body_areas)
  const tagsIn = (own: StudyLibrary["files"]) => own.flatMap((f) => tagsOf.get(f.id)!)

  const allCourses = courses.map(({ id, title, source, body_areas }) => {
    const own = files.filter((f) => f.course_id === id)
    return { item: { id, title, source, status: courseStatus(own) }, places: placesOf(tagsIn(own), areas, body_areas) }
  })
  const allModules = courses.flatMap((c) =>
    modules
      .filter((m) => m.course_id === c.id)
      .map((m) => ({
        item: { ...m, course: c.title },
        places: placesOf(tagsIn(files.filter((f) => f.module_id === m.id)), areas),
      })),
  )
  const allGaps = gaps
    .filter((g) => g.gap_status !== "dismissed")
    .map((g) => {
      const topic = topics.find((t) => t.id === g.topic_id)
      return { gap: toGapView(g), areas: topic ? [topic.area] : gapAreas(g.question, areas) }
    })

  return topicAreas(areas).map(({ area, label }) => {
    const here = <T>(all: { item: T; places: Place[] }[]): Placed<T>[] =>
      all
        .flatMap(({ item, places }) =>
          places.filter((p) => p.area === area).map(({ howMuch, share }) => ({ ...item, howMuch, share })),
        )
        .sort((a, b) => b.share - a.share)
    const own = allGaps.filter((g) => g.areas.includes(area)).map((g) => g.gap)
    return {
      area,
      label,
      courses: here(allCourses),
      modules: here(allModules),
      topics: topics.filter((t) => t.area === area),
      gaps: own,
      toStudy: own.filter((g) => g.status === "open").length,
    }
  })
}
