// functions/src/study/generate-report.ts — writes a course's report: a fuller account than the overview, one chapter a
// file, under the course's modules. How a run starts, saves and ends is in run-write-up.ts.
import type { SupabaseClient } from "@supabase/supabase-js"
import type { LoadedPassage } from "./load-passages.js"
import { countWords } from "./output.js"
import { linesIn, runWriteUp, sourceHash, type StudyRun, type WriteUp, type WriteUpOutcome } from "./run-write-up.js"
import type { Section, SectionSpec } from "./write-cited.js"

/** TWIN of the same types in lib/study/report-plan.ts (functions/ cannot import lib/). */
export interface ReportChapter {
  /** One file, or the pictures that share this chapter. */
  file_ids: string[]
  title: string
  source_hash: string
  sections: Section[]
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

/** Room for a chapter of the most lines, with the thinking. Only a ceiling: what is not used costs nothing. */
const MAX_TOKENS = 20_000

export const REPORT_FAILED = "Something went wrong writing this report. Press Try again."

const INSTRUCTION = `Write a full account of one part of a course, for a coach who will read it from start to finish instead of working through the part himself. The passages are everything that part contains, in reading order. Keep to their order and cover everything they teach, not only the main points.
Any line may be read alone, because the line before it may be left out. So name the study, muscle, test, exercise or person again in every line that is about it. Never write "that study", "those studies", "it", "its", "he", "she", "they" or "this part" for something that only another line names.
Write only lines that teach something. Write none about the title of the course or of a part, who presents it, or what is merely named, shown, asked or cited. Mention an exercise only when the passages say how to do it, how much, when or why.
Do not give the same fact in two sections.`

/** TWIN of teachingLines in lib/study/report-plan.ts. */
export const teachingLines = (words: number) => Math.min(40, Math.max(4, Math.round(words / 50)))

/** The other two lists' limits. LIST_LINES in lib/study/report-plan.ts is their sum. */
export const TEST_LINES = 16
export const RULE_LINES = 8

const sectionsFor = (words: number): SectionSpec[] => [
  {
    key: "teaching",
    about: `What this part teaches, in full and in the order it is taught. Up to ${teachingLines(words)} lines.`,
  },
  {
    key: "tests_and_exercises",
    about: `What the passages say about tests and exercises, such as how one is done, its dose or the result to aim for. One thing per line, and every line names its test or exercise. Up to ${TEST_LINES} lines.`,
  },
  {
    key: "rules_of_thumb",
    about: `Short practical rules the passages state, such as when to move on, hold back, stop or change something. Up to ${RULE_LINES} lines.`,
  },
]

interface Chapter {
  file_ids: string[]
  title: string
  source_hash: string
  passages: LoadedPassage[]
  words: number
}

/**
 * A chapter's title is stored as it is shown, so the page, the paper and whatever else reads the report agree. A file
 * name without spaces uses dashes for them: "Nuances-of-the-Neck.pdf" is "Nuances of the Neck". A Loom's name is a title
 * already: a dot in it starts no extension, and its dashes are its own.
 */
function nameOf({ file_kind, file_name }: LoadedPassage): string {
  if (file_kind === "loom") return file_name
  const name = file_name.replace(/(?<=.)\.[a-z0-9]{1,5}$/i, "")
  return /\s/.test(name) ? name : name.replace(/[-_]+/g, " ").trim() || name
}

/**
 * One module's passages, in reading order, as chapters: one a file, except that pictures next to each other in the same
 * lesson (or in none) share one. TWIN of groupChapters in lib/study/report-plan.ts, which works out the cost.
 */
export function groupChapters(passages: LoadedPassage[]): Chapter[] {
  const groups: LoadedPassage[][] = []
  for (const p of passages) {
    const last = groups.at(-1)?.at(-1)
    const together =
      last?.file_id === p.file_id ||
      (last?.file_kind === "image" && p.file_kind === "image" && last.lesson_id === p.lesson_id)
    if (together) groups.at(-1)!.push(p)
    else groups.push([p])
  }
  return groups.map((own) => {
    const file_ids = [...new Set(own.map((p) => p.file_id))]
    return {
      file_ids,
      title: file_ids.length > 1 ? (own[0].lesson_title ?? "Pictures") : nameOf(own[0]),
      source_hash: sourceHash(own.map((p) => p.id)),
      passages: own,
      words: own.reduce((n, p) => n + countWords(p.text), 0),
    }
  })
}

const report: WriteUp<ReportContent> = {
  kind: "report",
  failed: REPORT_FAILED,
  async compose({ earlier, modules, unread_files, write, saveDraft }) {
    const parts = modules.map(({ passages, ...m }) => ({ ...m, chapters: groupChapters(passages) }))
    const all = parts.flatMap((m) => m.chapters)

    // What an earlier run already wrote from exactly these passages is kept, under its current name, wherever it is now.
    const done = new Map<string, Pick<ReportChapter, "sections" | "dropped">>()
    for (const { source_hash, sections, dropped } of earlier?.modules.flatMap((m) => m.chapters) ?? []) {
      done.set(source_hash, { sections, dropped })
    }
    const soFar = (): ReportContent => ({
      modules: parts
        .map(({ chapters, ...m }) => ({
          ...m,
          chapters: chapters.flatMap(({ file_ids, title, source_hash }) => {
            const part = done.get(source_hash)
            return part ? [{ file_ids, title, source_hash, ...part }] : []
          }),
        }))
        .filter((m) => m.chapters.length > 0),
      unread_files,
    })
    const droppedIn = (c: ReportContent) => c.modules.flatMap((m) => m.chapters).reduce((n, ch) => n + ch.dropped, 0)

    for (const [i, { source_hash, passages, words }] of all.entries()) {
      if (done.has(source_hash)) continue
      const part = await write(`chapter ${i + 1} of ${all.length}`, {
        passages,
        instruction: INSTRUCTION,
        sections: sectionsFor(words),
        maxTokens: MAX_TOKENS,
      })
      done.set(source_hash, part)
      const draft = soFar()
      await saveDraft(draft, droppedIn(draft))
    }

    const content = soFar()
    if (!content.modules.some((m) => m.chapters.some((c) => linesIn(c).length > 0))) return null
    return { content, dropped: droppedIn(content) }
  },
}

export const generateReport = (supabase: SupabaseClient, run: StudyRun, limitMs?: number): Promise<WriteUpOutcome> =>
  runWriteUp(supabase, run, report, limitMs)
