// lib/study/overview-plan.ts — what an overview run would write from a course right now, and what that costs. Spends
// nothing. Server only (node:crypto).
import { createHash } from "node:crypto"
import { listStudyFiles, type StudyFile } from "@/lib/db/study-files"
import { isWaitingToBeRead } from "@/lib/study/course-status"
import { listStudyLessonsForCourse } from "@/lib/db/study-lessons"
import { listStudyModules } from "@/lib/db/study-modules"
import { listStudyPassageTexts } from "@/lib/db/study-chunks"
import { costLabel, estimateGenerationCost } from "@/lib/study/estimate"
import { byFileName } from "@/lib/study/file-order"
import { createServiceRoleClient } from "@/lib/supabase"

export type WrittenSection = { key: string; lines: { text: string; cites: string[] }[] }

/** TWIN of the same types in functions/src/study/generate-overview.ts (functions/ cannot import lib/). */
export interface OverviewModule {
  /** Null for the files in no module. */
  module_id: string | null
  title: string
  source_hash: string
  sections: WrittenSection[]
  dropped: number
}
export interface OverviewContent {
  modules: OverviewModule[]
  course: { sections: WrittenSection[]; dropped: number } | null
  unread_files: number
}

/** TWIN of sourceHash in functions/src/study/generate-overview.ts. */
export const sourceHash = (passageIds: string[]) => createHash("sha256").update(passageIds.join("\n")).digest("hex")

/** One module with something to write from (or the files in no module), as generateOverview will see it. */
export interface OverviewPart {
  module_id: string | null
  source_hash: string
  words: number
  /** The words of its longest passage. */
  longest: number
}

type Sortable = string | number
const compare = (a: Sortable[], b: Sortable[]) => {
  const i = a.findIndex((v, n) => v !== b[n])
  return i === -1 ? 0 : a[i] < b[i] ? -1 : 1
}

type Placed = { id: string; position: number }

/**
 * A course's passages by module, in reading order: the same files and the same order as loadPassages in
 * functions/src/study/load-passages.ts, so the hashes agree on what Try again still has to write, and on whether the
 * files have changed since. __tests__/lib/study/overview-plan.test.ts runs both over one course.
 */
export function groupPassages<P extends Placed & { file_id: string }>(
  {
    modules,
    lessons,
    files,
  }: {
    modules: Placed[]
    lessons: Placed[]
    files: Pick<StudyFile, "id" | "status" | "module_id" | "lesson_id" | "original_name">[]
  },
  passages: P[],
): { module_id: string | null; source_hash: string; passages: P[] }[] {
  const rankIn = (rows: Placed[]) => {
    const order = [...rows].sort((a, b) => compare([a.position, a.id], [b.position, b.id])).map((r) => r.id)
    return (id: string | null) => (id !== null && order.includes(id) ? order.indexOf(id) : rows.length)
  }
  const moduleRank = rankIn(modules)
  const lessonRank = rankIn(lessons)
  const ready = files.filter((f) => f.status === "ready").sort(byFileName)
  const placeOf = new Map(
    ready.map((f, i) => [f.id, [moduleRank(f.module_id), lessonRank(f.lesson_id), i] as Sortable[]]),
  )
  const moduleOf = new Map(ready.map((f) => [f.id, f.module_id]))

  const groups = new Map<string | null, P[]>()
  for (const p of passages
    .filter((p) => placeOf.has(p.file_id))
    .sort((a, b) => compare([...placeOf.get(a.file_id)!, a.position], [...placeOf.get(b.file_id)!, b.position]))) {
    const module_id = moduleOf.get(p.file_id)!
    groups.set(module_id, [...(groups.get(module_id) ?? []), p])
  }
  return [...groups].map(([module_id, own]) => ({
    module_id,
    source_hash: sourceHash(own.map((p) => p.id)),
    passages: own,
  }))
}

/** A course's lists and its passages by module, for working out what a write-up of either kind would be made from. */
export async function loadCoursePassages(businessId: string, courseId: string) {
  const [modules, lessons, files, passages] = await Promise.all([
    listStudyModules(businessId, courseId),
    listStudyLessonsForCourse(businessId, courseId),
    listStudyFiles(businessId, courseId),
    listStudyPassageTexts(createServiceRoleClient(), businessId, courseId),
  ])
  return {
    files,
    modules: groupPassages({ modules, lessons, files }, passages),
    unreadFiles: files.filter((f) => isWaitingToBeRead(f)).length,
  }
}

export const countWords = (passages: { text: string }[]) =>
  passages.reduce((n, p) => n + p.text.split(/\s+/).filter(Boolean).length, 0)

/** What a part's cost goes by. */
export const sizeOf = (passages: { text: string }[]) => ({
  words: countWords(passages),
  longest: Math.max(...passages.map((p) => countWords([p]))),
})

export async function loadOverviewPlan(
  businessId: string,
  courseId: string,
): Promise<{ parts: OverviewPart[]; unreadFiles: number }> {
  const { modules, unreadFiles } = await loadCoursePassages(businessId, courseId)
  return {
    parts: modules.map(({ module_id, source_hash, passages }) => ({
      module_id,
      source_hash,
      ...sizeOf(passages),
    })),
    unreadFiles,
  }
}

/**
 * Output tokens allowed for, thinking included. A module of 23 lines used about 5,000, going by its cost
 * (18 December 2026). These allow for up to 36 lines a module and 20 for the course: the sums
 * of the limits in functions/src/study/generate-overview.ts (tested).
 */
export const MODULE_TOKENS = 8_000
const COURSE_TOKENS = 5_000
export const MODULE_LINES = 36
export const COURSE_LINES = 20

/**
 * The cost of the modules not already in `draft` (pass null for a fresh run), plus the course overview. The course
 * overview reads only the passages the modules cite; which ones is not known yet, so the whole course is counted: it
 * can never read more than that.
 */
export function estimateOverview(parts: OverviewPart[], draft: OverviewContent | null): { usd: number; label: string } {
  const left = parts.filter(
    (p) => !draft?.modules.some((m) => m.module_id === p.module_id && m.source_hash === p.source_hash),
  )
  const course = estimateGenerationCost({
    words: parts.reduce((n, p) => n + p.words, 0),
    longest: Math.max(0, ...parts.map((p) => p.longest)),
    outputTokens: COURSE_TOKENS,
    lines: COURSE_LINES,
  })
  const usd = left.reduce(
    (n, { words, longest }) =>
      n + estimateGenerationCost({ words, longest, outputTokens: MODULE_TOKENS, lines: MODULE_LINES }),
    course,
  )
  return { usd, label: costLabel(usd) }
}
