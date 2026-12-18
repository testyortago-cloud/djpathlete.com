// lib/study/report-plan.ts — what a report run would write from a course right now, and what that costs. Spends nothing.
// Server only. Also the one place that answers the same for every kind of write-up.
import type { StudyFile } from "@/lib/db/study-files"
import type { StudyOutput, WriteUpKind } from "@/lib/db/study-outputs"
import { estimateAudio, loadAudioPlan, type AudioDraft } from "@/lib/study/audio-plan"
import { costLabel, estimateGenerationCost } from "@/lib/study/estimate"
import {
  estimateOverview,
  loadCoursePassages,
  loadOverviewPlan,
  sizeOf,
  sourceHash,
  type OverviewContent,
  type WrittenSection,
} from "@/lib/study/overview-plan"

/** TWIN of the same types in functions/src/study/generate-report.ts (functions/ cannot import lib/). */
export interface ReportChapter {
  /** One file, or the pictures that share this chapter. */
  file_ids: string[]
  title: string
  source_hash: string
  sections: WrittenSection[]
  dropped: number
}
export interface ReportModule {
  /** Null for the files in no module. */
  module_id: string | null
  title: string
  /** The same hash as the overview's, so both can be compared with the course's files in one way. */
  source_hash: string
  chapters: ReportChapter[]
}
export interface ReportContent {
  modules: ReportModule[]
  unread_files: number
}

/** One chapter, as generateReport will see it. */
export interface ReportPart {
  file_ids: string[]
  source_hash: string
  words: number
  /** The words of its longest passage. */
  longest: number
}

/** TWIN of teachingLines in functions/src/study/generate-report.ts. */
export const teachingLines = (words: number) => Math.min(40, Math.max(4, Math.round(words / 50)))

/**
 * One module's passages, in reading order, as chapters: one a file, except that pictures next to each other in the same
 * lesson (or in none) share one. TWIN of groupChapters in functions/src/study/generate-report.ts.
 * __tests__/lib/study/report-plan.test.ts runs both over one course.
 */
export function groupChapters(
  files: Pick<StudyFile, "id" | "kind" | "lesson_id">[],
  passages: { id: string; file_id: string; text: string }[],
): ReportPart[] {
  const fileOf = new Map(files.map((f) => [f.id, f]))
  const groups: (typeof passages)[] = []
  for (const p of passages) {
    const last = groups.at(-1)?.at(-1)
    const [before, now] = [last && fileOf.get(last.file_id), fileOf.get(p.file_id)]
    const together =
      last?.file_id === p.file_id ||
      (before?.kind === "image" && now?.kind === "image" && before.lesson_id === now.lesson_id)
    if (together) groups.at(-1)!.push(p)
    else groups.push([p])
  }
  return groups.map((own) => ({
    file_ids: [...new Set(own.map((p) => p.file_id))],
    source_hash: sourceHash(own.map((p) => p.id)),
    ...sizeOf(own),
  }))
}

export async function loadReportPlan(
  businessId: string,
  courseId: string,
): Promise<{ parts: ReportPart[]; unreadFiles: number }> {
  const { modules, files, unreadFiles } = await loadCoursePassages(businessId, courseId)
  return { parts: modules.flatMap((m) => groupChapters(files, m.passages)), unreadFiles }
}

/** The limits of a chapter's other two lists, TEST_LINES and RULE_LINES in generate-report.ts, together. */
export const LIST_LINES = 24
/**
 * Output tokens allowed for: so many to start a chapter (Sonnet always thinks first), and so many a line it may have.
 * Going by their cost (18 December 2026), 8 chapters of 296 lines used about 21,000, and an overview's module of 23
 * lines about 5,000. These allow 55,000 for those chapters, and 5,100 for the shortest chapter there can be.
 */
const TOKENS_PER_CHAPTER = 3_000
const TOKENS_PER_LINE = 75

/** The cost of the chapters not already in `draft` (pass null for a fresh run). */
export function estimateReport(parts: ReportPart[], draft: ReportContent | null): { usd: number; label: string } {
  const written = new Set(draft?.modules.flatMap((m) => m.chapters).map((c) => c.source_hash))
  const left = parts.filter((p) => !written.has(p.source_hash))
  const usd = left.reduce((n, { words, longest }) => {
    const lines = teachingLines(words) + LIST_LINES
    return (
      n + estimateGenerationCost({ words, longest, outputTokens: TOKENS_PER_CHAPTER + lines * TOKENS_PER_LINE, lines })
    )
  }, 0)
  return { usd, label: costLabel(usd) }
}

/** `estimate` takes the draft to carry on from, or null for everything. */
export interface WriteUpPlan {
  parts: { words: number }[]
  unreadFiles: number
  estimate: (draft: StudyOutput<WriteUpKind>["draft"]) => { usd: number; label: string }
}

/** The draft must be of the same kind: the row it comes from is found by that kind. */
export async function loadWriteUpPlan(kind: WriteUpKind, businessId: string, courseId: string): Promise<WriteUpPlan> {
  if (kind === "audio") {
    const plan = await loadAudioPlan(businessId, courseId)
    return { ...plan, estimate: (draft) => estimateAudio(plan.parts, draft as AudioDraft | null) }
  }
  if (kind === "report") {
    const plan = await loadReportPlan(businessId, courseId)
    return { ...plan, estimate: (draft) => estimateReport(plan.parts, draft as ReportContent | null) }
  }
  const plan = await loadOverviewPlan(businessId, courseId)
  return { ...plan, estimate: (draft) => estimateOverview(plan.parts, draft as OverviewContent | null) }
}
